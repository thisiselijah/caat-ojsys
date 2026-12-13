"""Runs TLC on ExamVisibility.tla: who sees an exam's problems when a teacher changes
someone's role (TA -> student) while they have the site open.

    python3 exam_visibility.py

Each run says what it shows: "proved" (TLC checked every state) or "reproduced" (TLC
found the expected counterexample, printed step by step). Needs Java 11+ and
tla2tools.jar, as outage.py.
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

# What design "fixed" stands for, in the code: if one of these goes, the model is wrong.
ANCHORS = {
    # Roles come from the database on every request, not from the cookie.
    "web/src/lib/auth.ts": [
        "export const getCurrentUser = cache(",
        "taCourseIds: taCourseIdsSql",
        "m.role = 'ta'",
        "return isTeacher(user) || user.taCourseIds.length > 0;",  # isStaff: a TA of any course
        "await outsideExam(user);",                                # the dashboard is under the exam lock
        "await problemHeldBack(user.id, problemId)",               # requireProblemStaff
    ],
    # Exams not yet started, of courses where the user is a student.
    "web/src/lib/exam.ts": ['eq(courseMembers.role, "student")', 'eq(assignments.kind, "exam"), sql`now() < ${assignments.startsAt}`'],
    # Staff see the bank but those; students once an assignment of their course has started.
    "web/src/lib/problems.ts": ["if (isStaff(viewer)) return not(heldBackSql(viewer.id));", "lte(assignments.startsAt, sql`now()`)"],
    "web/src/app/(app)/problems/[id]/page.tsx": ["enforceExamLock(user.id, { problemId })", "blockedForProblem(lock, problemId)"],
    # Every way into one problem from the dashboard.
    "web/src/app/(workbench)/dashboard/problems/[id]/page.tsx": ["await requireStaff()", "await problemHeldBack(user.id, problemId)"],
    "web/src/app/(workbench)/dashboard/problems/[id]/actions.ts": ["requireProblemStaff(problemId)"],
    "web/src/app/dashboard/problems/page.tsx": ["not(heldBackSql(user.id))"],
    "web/src/app/dashboard/courses/[id]/assignments/[assignmentId]/page.tsx": ["not(heldBackSql(data.user.id))"],
    "web/src/app/dashboard/courses/[id]/assignments/actions.ts": ["await problemHeldBack(user.id, problemId)"],
    "web/src/lib/submissions.ts": ["!(await problemHeldBack(viewer.id, problemId))"],
    # The role in the sidebar, which is in a layout.
    "web/src/app/(app)/sidebar.tsx": ["identityLabel={userLabel(user)}"],
    "web/src/app/(app)/layout.tsx": ["<Sidebar />"],
}
# Every workbench action on a problem goes through requireProblemStaff.
WORKBENCH_ACTIONS = "web/src/app/(workbench)/dashboard/problems/[id]/actions.ts"

ONE = '{"A"}'
TWO = '{"A", "B"}'
# (design, courses, max role changes, invariants, expected: "pass" or the one that breaks, what it shows)
RUNS = [
    ("fixed", ONE, 3, ["TypeOK", "ServerSafe", "DisplayHonest"], "pass",
     "TA -> student in the exam's course: from the next request on, the server goes by the new role"),
    ("fixed", ONE, 3, ["NotOnScreenAfterDemotion"], "NotOnScreenAfterDemotion",
     "... but the page already on the screen keeps the problem until the next request"),
    ("fixed", ONE, 3, ["NotBackAfterDemotion"], "NotBackAfterDemotion",
     "... and Back brings it back after leaving it (the router's cache, no request)"),
    ("fixed", ONE, 3, ["NotTaLabelAfterDemotion"], "NotTaLabelAfterDemotion",
     "... and the sidebar keeps saying 助教 until a full reload (links inside the site keep the layout)"),
    ("old", TWO, 2, ["ServerSafe"], "ServerSafe",
     "before the fix: a student of the exam's course who is a TA of another course saw the problem before the exam"),
    ("old", TWO, 2, ["NoProblemOutsideRoom"], "NoProblemOutsideRoom",
     "before the fix: ... and during it, from outside the exam room, through the workbench"),
    ("fixed", TWO, 3, ["TypeOK", "ServerSafe", "DisplayHonest", "NoProblemOutsideRoom"], "pass",
     "a student of the exam's course is a student for its problems, whatever else they are, any role changes"),
    ("fixed", TWO, 3, ["NotOnScreenAfterDemotion"], "NotOnScreenAfterDemotion",
     "two courses too: a page already on the screen can't be taken back"),
]

failed = 0


def cfg(design, courses, changes, invariants):
    return (f'CONSTANTS Courses = {courses} MaxChanges = {changes} Design = "{design}"\n'
            "SPECIFICATION Spec\n"
            f"INVARIANTS {' '.join(invariants)}\n")


def story(output):
    """The counterexample, one line a step: the action, then the roles, the exam and the tab."""
    lines = []
    for m in re.finditer(r"^State \d+: <(\w+)[^\n]*\n(.*?)(?=^State \d+:|\Z)", output, re.M | re.S):
        action, body = m.group(1), m.group(2)
        get = lambda name: " ".join((re.search(rf"^/\\ {name} = (.*?)(?=^/\\ |\Z)", body, re.M | re.S) or [None, "?"])[1].split())
        role = re.sub(r'"', "", get("role")).replace(" |-> ", "=")
        tab = get("tab")
        page = re.search(r'page \|-> "(\w+)"', tab)
        shows = "題目在畫面上" if "shows |-> TRUE" in tab else "沒有題目"
        label = re.search(r'label \|-> "(\w+)"', tab)
        via = re.search(r'via \|-> "(\w+)"', tab)
        lines.append(f"{'Init' if action == 'Initial' else action:9} role {role}  {get('phase').strip(chr(34))}"
                     f"{'  在考場' if get('inRoom') == 'TRUE' else ''}  分頁: {page.group(1) if page else '?'}, {shows}"
                     f"{', 側邊欄 ' + label.group(1) if label and label.group(1) != 'none' else ''}")
    return "\n".join("              " + l for l in lines)


def run(design, courses, changes, invariants, expected, what, work):
    global failed
    (work / "MC.cfg").write_text(cfg(design, courses, changes, invariants))
    out = subprocess.run(
        ["java", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-config", "MC.cfg", "-workers", "auto",
         "-deadlock", "-metadir", str(work / "meta"), "ExamVisibility.tla"],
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
    missing = [f"{f}: {n}" for f, needles in ANCHORS.items() for n in needles if n not in source(f)]
    actions = source(WORKBENCH_ACTIONS)
    guarded = re.findall(r"^export async function \w+\(\s*problemId: number[^{]*\{\s*(?:const user = )?await (\w+)\(", actions, re.M)
    if not guarded or any(g != "requireProblemStaff" for g in guarded):
        missing.append(f"{WORKBENCH_ACTIONS}: every action on a problem starts with requireProblemStaff ({guarded})")
    if missing:
        sys.exit("the code no longer matches the model:\n  " + "\n  ".join(missing))
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        shutil.copy(HERE / "ExamVisibility.tla", work)
        print("exam visibility: role changes, the server and the open tab together (TLC)")
        for r in RUNS:
            run(*r, work)
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
