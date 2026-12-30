"""Can the system leave orphan data: rows whose owner is gone, references to rows that
aren't there, or things nobody will ever clean up?

    python3 orphans.py

Needs Docker (a throwaway database with every migration, as the e2e tests), Node, Java
11+ with tla2tools.jar (as outage.py) and z3. Five parts:

1. The schema as PostgreSQL has it: every column that names another row has a foreign
   key, enforced (validated, not deferrable, no trigger turned off), and the code never
   turns them off. Columns that look like references but aren't are listed, with why.
2. Z3, over those foreign keys: a DELETE of any rows, with PostgreSQL's ON DELETE rules,
   never leaves a reference to a missing row; so every row's owner chain reaches a
   table people can see (the roots, listed with the page that shows them).
3. Z3, each delete in the code (anchored to it): the teacher's delete never runs into
   a foreign key and takes all that hangs on it; the TA's, under its own check, too;
   whatever the database refuses rolls back whole (one transaction).
4. Z3, tables with no owner to cascade from (logged-out sessions, login throttles,
   reset links, submit keys): what is left over stays bounded.
5. TLC on GoJudgeFiles.tla: compiled programs in go-judge's file store, outside the
   database. Freed on every normal path; lost answers, failed DELETEs and crashes leave
   orphans, which -file-timeout reclaims, and never while judging still needs them.
"""

import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
from graphlib import CycleError, TopologicalSorter
from pathlib import Path

import z3

from common import ROOT, counterexample, done, number, prove, source
from outage import JAR

HERE = Path(__file__).resolve().parent
failed = 0


def fail(message):
    global failed
    failed += 1
    print(f"  FAILED      {message}")


# ── 1. The schema ─────────────────────────────────────────────────────────────

# Columns that look like references but name no row: why each needs no foreign key.
NOT_ROWS = {
    ("users", "account"): "the login name itself",
    ("users", "active_session"): "the sid in the latest login's cookie; the next login replaces it",
    ("revoked_sessions", "sid"): "a logged-out cookie's sid; bounded, part 4",
    ("login_throttles", "key"): "user:<id>, device:…, unknown:<hash>; bounded, part 4 (user ids are never reused)",
    ("course_invitations", "account"): "a student ID that may have no account yet; goes with the course, on joining, or by 取消邀請",
    ("course_invitations", "token_hash"): "SHA-256 of a mailed token",
    ("password_resets", "token_hash"): "SHA-256 of a reset token (the primary key)",
    ("courses", "join_token"): "the secret of the invite link",
    ("submissions", "lease_token"): "the worker's lease on a job it is judging",
    ("submit_keys", "key"): "the browser's idempotency key (the primary key)",
    ("system_settings", "key"): "a setting's name",
}
LOOKS_LIKE_A_REFERENCE = re.compile(r"(_id|_by|sid|key|token|account|session|hash)$")

# Tables with no owner (no NOT NULL foreign key): where people see their rows.
ROOTS = {
    "users": "web/src/app/dashboard/accounts/page.tsx",
    "courses": "web/src/app/dashboard/courses/page.tsx",
    "problems": "web/src/app/dashboard/problems/page.tsx",
    "announcements": "web/src/app/dashboard/announcements/page.tsx",
    "system_settings": "web/src/app/dashboard/settings/page.tsx",
    "revoked_sessions": None,  # internal: bounded, part 4
    "login_throttles": None,   # internal: bounded, part 4
}

# Nothing at run time may switch constraints off.
DISABLING = re.compile(r"session_replication_role|DISABLE\s+TRIGGER|NOT\s+VALID|DROP\s+CONSTRAINT|SET\s+CONSTRAINTS", re.I)
RUNTIME = ["web/src", "worker/src", "scripts"]


def load_schema():
    out = subprocess.run(["node", str(HERE / "schema-dump.mjs")], cwd=ROOT, capture_output=True, text=True)
    if out.returncode:
        sys.exit("could not dump the schema (Docker running?):\n" + out.stderr[-2000:])
    return json.loads(out.stdout)


def check_schema(schema):
    print("1. the schema after every migration (PostgreSQL's catalog)")
    columns = schema["columns"]
    fks = schema["foreignKeys"]
    covered = {(fk["child"], c) for fk in fks for c in fk["columns"]}
    tables = sorted({c["table"] for c in columns})

    ints = [c for c in columns if c["udt"] in ("int2", "int4", "int8") and re.search(r"(_id|_by)$", c["column"])]
    missing = [f"{c['table']}.{c['column']}" for c in ints if (c["table"], c["column"]) not in covered]
    if missing:
        fail(f"columns holding a row's id without a foreign key: {missing}")
    else:
        print(f"  checked     all {len(ints)} id columns have a foreign key ({len(fks)} foreign keys, {len(tables)} tables)")

    others = [(c["table"], c["column"]) for c in columns
              if LOOKS_LIKE_A_REFERENCE.search(c["column"]) and (c["table"], c["column"]) not in covered]
    unexplained = [f"{t}.{c}" for t, c in others if (t, c) not in NOT_ROWS]
    stale = [f"{t}.{c}" for t, c in NOT_ROWS if (t, c) not in set(others)]
    if unexplained or stale:
        fail(f"reference-like columns not explained: {unexplained}; explained but gone: {stale}")
    else:
        print(f"  checked     the other {len(others)} reference-like columns name no row:")
        for (t, c), why in NOT_ROWS.items():
            print(f"                {t}.{c}: {why}")

    bad = [fk["name"] for fk in fks if not fk["validated"] or fk["deferrable"]
           or fk["on_delete"] not in ("cascade", "set null", "restrict", "no action")]
    off = [f"{t['table']}.{t['name']}" for t in schema["triggers"] if t["enabled"] != "O"]
    if bad or off:
        fail(f"foreign keys not enforced as assumed: {bad}; triggers turned off: {off}")
    else:
        print("  checked     every foreign key validated, not deferrable, checked at each statement; no trigger off")

    # The triggers people wrote only bump a revision or notify: no rows made or removed.
    baseline = source("web/drizzle/0000_baseline.sql")
    bodies = re.findall(r"CREATE (?:OR REPLACE )?FUNCTION.*?\$\$(.*?)\$\$", baseline, re.S)
    makers = [b for b in bodies if re.search(r"\b(INSERT\s+INTO|DELETE\s+FROM)\b", b, re.I)]
    later = [p.name for p in sorted((ROOT / "web/drizzle").glob("*.sql")) if p.name != "0000_baseline.sql"
             and re.search(r"CREATE (OR REPLACE )?FUNCTION|CREATE TRIGGER", p.read_text())]
    if makers or later:
        fail(f"trigger functions that insert or delete, or triggers added later: {len(makers)}, {later}")
    else:
        names = ", ".join(sorted({t["name"] for t in schema["triggers"]}))
        print(f"  checked     triggers ({names}) neither insert nor delete rows")

    hits = [f"{p.relative_to(ROOT)}" for d in RUNTIME for p in (ROOT / d).rglob("*")
            if p.is_file() and p.suffix in (".ts", ".tsx", ".rs", ".sh", ".sql") and DISABLING.search(p.read_text(errors="ignore"))]
    if hits:
        fail(f"code that can switch constraints off: {hits}")
    else:
        print("  checked     no code turns constraints off (replication role, DISABLE TRIGGER, NOT VALID, …)")

    ids = [c["table"] for c in columns if c["column"] == "id"]
    reused = [t for t in ids if not next(c for c in columns if c["table"] == t and c["column"] == "id")["identity"]]
    if reused:
        fail(f"ids that may be reused: {reused}")
    else:
        print(f"  checked     ids are identity columns, never reused ({', '.join(ids)}): a leftover id can't name someone new")

    owned = {fk["child"] for fk in fks if all(not next(c for c in columns if c["table"] == fk["child"] and c["column"] == col)["nullable"]
                                              for col in fk["columns"])}
    roots = set(tables) - owned
    if roots != set(ROOTS):
        fail(f"tables without an owner: {sorted(roots)}, expected {sorted(ROOTS)}")
    else:
        for t, page in ROOTS.items():
            if page and not (ROOT / page).exists():
                fail(f"{t}: {page} is gone")
        print(f"  checked     tables without an owner: {', '.join(sorted(roots))} (listed in the dashboard, or bounded in part 4)")
    return tables, fks, columns


# ── 2. Any delete, by PostgreSQL's rules ──────────────────────────────────────

class Model:
    """The foreign keys as functions between sorts: a row of the child table has a
    reference (`has`, false = NULL) to `ref`, a row of the parent table."""

    def __init__(self, tables, fks, columns):
        self.S = {t: z3.DeclareSort(t) for t in tables}
        nullable = {(c["table"], c["column"]): c["nullable"] for c in columns}
        self.edges = []
        for fk in fks:
            e = dict(fk, nullable=any(nullable[(fk["child"], c)] for c in fk["columns"]))
            e["ref"] = z3.Function(f"ref_{fk['name']}", self.S[fk["child"]], self.S[fk["parent"]])
            self.edges.append(e)
        self.by_name = {e["name"]: e for e in self.edges}
        try:  # Acyclic: the rows a delete takes are then exactly defined (no circular cascade).
            TopologicalSorter({t: {e["parent"] for e in self.edges if e["child"] == t} for t in tables}).static_order()
        except CycleError as err:
            sys.exit(f"the foreign keys form a cycle: {err}")
        self.n = 0

    def state(self, tag):
        return {
            "alive": {t: z3.Function(f"alive_{t}_{tag}", s, z3.BoolSort()) for t, s in self.S.items()},
            "has": {e["name"]: z3.Function(f"has_{e['name']}_{tag}", self.S[e["child"]], z3.BoolSort()) for e in self.edges},
        }

    def facts(self, st):
        """What holds in any state: NOT NULL references are never NULL; a composite key's
        parts are the single keys on the same columns (submissions → assignment_problems).
        A part that is a key on neither side (a subtask's name) is a plain value: the row
        may have a reference or not, whatever the other parts are."""
        out = []
        for e in self.edges:
            x = z3.Const("x", self.S[e["child"]])
            if not e["nullable"]:
                out.append(z3.ForAll([x], st["has"][e["name"]](x)))
            if len(e["columns"]) > 1:
                parts, plain = [], False
                for col, pcol in zip(e["columns"], e["parent_columns"]):
                    mine = [f for f in self.edges if f["child"] == e["child"] and f["columns"] == [col]]
                    theirs = [g for g in self.edges if g["child"] == e["parent"] and g["columns"] == [pcol]]
                    if not mine and not theirs:
                        plain = True
                        continue
                    if not mine or not theirs or mine[0]["parent"] != theirs[0]["parent"]:
                        sys.exit(f"{e['name']}: column {col} isn't a single foreign key to the same table")
                    f, g = mine[0], theirs[0]
                    if "set null" in (f["on_delete"], e["on_delete"]):
                        sys.exit(f"{e['name']}: a part set to NULL on delete is not modelled")
                    out.append(z3.ForAll([x], z3.Implies(st["has"][e["name"]](x), g["ref"](e["ref"](x)) == f["ref"](x))))
                    parts.append(st["has"][f["name"]](x))
                has = st["has"][e["name"]](x)
                out.append(z3.ForAll([x], z3.Implies(has, z3.And(parts)) if plain else has == z3.And(parts)))
        return out

    def intact(self, st):
        """No dangling reference: every row's reference names a row that is there."""
        out = []
        for e in self.edges:
            x = z3.Const("x", self.S[e["child"]])
            out.append(z3.ForAll([x], z3.Implies(z3.And(st["alive"][e["child"]](x), st["has"][e["name"]](x)),
                                                 st["alive"][e["parent"]](e["ref"](x)))))
        return z3.And(out)

    def delete(self, st, where):
        """One DELETE statement: `where[t](st, x)` picks rows of t (missing = none).
        Returns (state after, it went through, definitions). ON DELETE: cascade takes the
        child too (exactly the rows reached: the graph is acyclic), set null clears the
        reference, restrict / no action refuse if a remaining row still refers to it."""
        self.n += 1
        tag = f"d{self.n}"
        gone = {t: z3.Function(f"gone_{t}_{tag}", s, z3.BoolSort()) for t, s in self.S.items()}
        after = self.state(tag)
        defs = []
        for t, s in self.S.items():
            x = z3.Const("x", s)
            reasons = [where[t](st, x)] if t in where else []
            for e in self.edges:
                if e["child"] == t and e["on_delete"] == "cascade":
                    reasons.append(z3.And(st["has"][e["name"]](x), gone[e["parent"]](e["ref"](x))))
            defs.append(z3.ForAll([x], gone[t](x) == z3.And(st["alive"][t](x), z3.Or(reasons) if reasons else False)))
            defs.append(z3.ForAll([x], after["alive"][t](x) == z3.And(st["alive"][t](x), z3.Not(gone[t](x)))))
        ok = []
        for e in self.edges:
            x = z3.Const("x", self.S[e["child"]])
            has, hit = st["has"][e["name"]](x), gone[e["parent"]](e["ref"](x))
            if e["on_delete"] == "set null":
                defs.append(z3.ForAll([x], after["has"][e["name"]](x) == z3.And(has, z3.Not(hit))))
            else:
                defs.append(z3.ForAll([x], after["has"][e["name"]](x) == has))
            if e["on_delete"] in ("restrict", "no action"):
                ok.append(z3.ForAll([x], z3.Not(z3.And(after["alive"][e["child"]](x), after["has"][e["name"]](x), hit))))
        return after, z3.And(ok), defs

    def transaction(self, st, statements):
        """Statements in one transaction: (state after, all went through, definitions).
        If one doesn't, PostgreSQL rolls back all of them: the state before stays."""
        defs, ok = [], []
        for where in statements:
            st, went, d = self.delete(st, where)
            defs += d
            ok.append(went)
        return st, z3.And(ok), defs


def any_delete(m):
    print("2. any DELETE, with PostgreSQL's ON DELETE rules (Z3, every foreign key above)")
    s0 = m.state("s0")
    picked = {t: z3.Function(f"picked_{t}", s, z3.BoolSort()) for t, s in m.S.items()}
    s1, ok, defs = m.delete(s0, {t: (lambda st, x, t=t: picked[t](x)) for t in m.S})
    prove("a DELETE of any rows of any tables, cascades included, leaves no dangling reference",
          z3.Implies(z3.And(m.intact(s0), *m.facts(s0), *defs, ok), m.intact(s1)))
    print("              (refused = rolled back: the state before, intact. INSERT and UPDATE are refused by the")
    print("              foreign key itself, which locks the row it names, so a concurrent DELETE waits.)")
    owned = [e for e in m.edges if not e["nullable"]]
    claims = []
    for e in owned:
        x = z3.Const("x", m.S[e["child"]])
        claims.append(z3.ForAll([x], z3.Implies(s1["alive"][e["child"]](x), s1["alive"][e["parent"]](e["ref"](x)))))
    prove(f"so after it every row's owner is there ({len(owned)} owning keys), up to a root",
          z3.Implies(z3.And(m.intact(s0), *m.facts(s0), *defs, ok), z3.And(claims)))
    kept = [f"{e['child']}.{e['columns'][0]}" for e in m.edges if e["on_delete"] == "set null"]
    print(f"              set to NULL, the row staying with its owner: {', '.join(kept)}")


# ── 3. The deletes in the code ────────────────────────────────────────────────

def body(path, name):
    """The text of function `name` in `path`, to its end (the next top-level declaration)."""
    text = source(path)
    m = re.search(rf"^(?:export )?async function {name}\(", text, re.M)
    if not m:
        return None
    rest = text[m.end():]
    end = re.search(r"^(?:export |async function |function |const |type )", rest, re.M)
    return rest[: end.start() if end else len(rest)]


def in_order(text, needles):
    at = 0
    for n in needles:
        i = text.find(n, at)
        if i < 0:
            return n
        at = i + len(n)
    return None


COURSE = "web/src/app/dashboard/courses/actions.ts"
ASSIGNMENTS = "web/src/app/dashboard/courses/[id]/assignments/actions.ts"
PROBLEMS = "web/src/app/dashboard/problems/actions.ts"
WORKBENCH = "web/src/app/(workbench)/dashboard/problems/[id]/actions.ts"
DELETION = "web/src/lib/deletion.ts"


def app_deletes(m):
    print("3. the deletes in the code: one transaction each (Z3, anchored to the code)")
    E = m.by_name
    sub = lambda col: next(e for e in m.edges if e["child"] == "submissions" and e["columns"] == [col])
    s_user, s_problem, s_assign = sub("user_id"), sub("problem_id"), sub("assignment_id")
    s_ap = next(e for e in m.edges if e["child"] == "submissions" and len(e["columns"]) == 2)
    ap = lambda col: next(e for e in m.edges if e["child"] == "assignment_problems" and e["columns"] == [col])
    ap_assign, ap_problem = ap("assignment_id"), ap("problem_id")
    a_course = next(e for e in m.edges if e["child"] == "assignments" and e["columns"] == ["course_id"])
    S = m.S
    kept = z3.Function("kept", S["submissions"], z3.BoolSort())  # isKept: not a practice run, not a check
    u, p, a, c, t = (z3.Const(n, S[k]) for n, k in
                     [("u", "users"), ("p", "problems"), ("a", "assignments"), ("c", "courses"), ("t", "testcases")])
    the_ap = z3.Const("ap", S["assignment_problems"])
    g, a_case = z3.Const("g", S["subtasks"]), z3.Const("a_case", S["testcases"])
    t_subtask = E["testcases_subtask_fk"]
    ref = lambda e, x: e["ref"](x)
    has = lambda st, e, x: st["has"][e["name"]](x)

    def subs(cond):
        return {"submissions": cond}

    # (name, where in the code: file, function, in order; guard (TA) or None; statements; the target)
    ops = [
        ("deleteUser, a teacher's (purge)", (DELETION, "deleteUser", ["if (purge) await deleteAllSubmissions(tx, submissions.userId, userId);",
                                                                       "await tx.delete(users).where(eq(users.id, userId));"]),
         None, [subs(lambda st, x: z3.And(has(st, s_user, x), ref(s_user, x) == u)), {"users": lambda st, x: x == u}], ("users", u)),
        ("deleteUser, a TA's (only if nothing to keep)", (DELETION, "deleteUser", ["else if (await hasKeptSubmissions(tx, submissions.userId, userId)) return TEACHER_ONLY;",
                                                                                   "else await deleteDisposableSubmissions(tx, submissions.userId, userId);",
                                                                                   "await tx.delete(users)"]),
         lambda st: no_kept(st, lambda x: ref(s_user, x) == u),
         [subs(lambda st, x: z3.And(ref(s_user, x) == u, z3.Not(kept(x)))), {"users": lambda st, x: x == u}], ("users", u)),
        ("deleteProblem, a teacher's", (PROBLEMS, "deleteProblem", ["await deleteAllSubmissions(tx, submissions.problemId, problemId);",
                                                                     "await tx.delete(assignmentProblems).where(eq(assignmentProblems.problemId, problemId));",
                                                                     "await tx.delete(problems).where(eq(problems.id, problemId));"]),
         None, [subs(lambda st, x: ref(s_problem, x) == p), {"assignment_problems": lambda st, x: ref(ap_problem, x) == p},
                {"problems": lambda st, x: x == p}], ("problems", p)),
        ("deleteProblem, a TA's (unused, nothing to keep)", (PROBLEMS, "deleteProblem", ["if (await hasKeptSubmissions(tx, submissions.problemId, problemId)) return TEACHER_ONLY;",
                                                                                         "if (usage) return",
                                                                                         "await deleteDisposableSubmissions(tx, submissions.problemId, problemId);",
                                                                                         "await tx.delete(problems)"]),
         lambda st: z3.And(no_kept(st, lambda x: ref(s_problem, x) == p), unused(st, p)),
         [subs(lambda st, x: z3.And(ref(s_problem, x) == p, z3.Not(kept(x)))), {"problems": lambda st, x: x == p}], ("problems", p)),
        ("removeAssignment, a teacher's", (ASSIGNMENTS, "removeAssignment", ["if (teacher) await deleteAllSubmissions(tx, submissions.assignmentId, assignmentId);",
                                                                             "await tx.delete(assignments).where(eq(assignments.id, assignmentId));"]),
         None, [subs(lambda st, x: z3.And(has(st, s_assign, x), ref(s_assign, x) == a)), {"assignments": lambda st, x: x == a}], ("assignments", a)),
        ("removeAssignment, a TA's (nothing to keep)", (ASSIGNMENTS, "removeAssignment", ["else if (await hasKeptSubmissions(tx, submissions.assignmentId, assignmentId)) return TEACHER_ONLY;",
                                                                                          "await tx.delete(assignments)"]),
         lambda st: no_kept(st, lambda x: z3.And(has(st, s_assign, x), ref(s_assign, x) == a)),
         [{"assignments": lambda st, x: x == a}], ("assignments", a)),
        ("removeAssignmentProblem, a teacher's", (ASSIGNMENTS, "removeAssignmentProblem", ["await tx.delete(submissions).where(its);", "await tx.delete(assignmentProblems).where(here);"]),
         None, [subs(lambda st, x: z3.And(has(st, s_assign, x), ref(s_assign, x) == ref(ap_assign, the_ap), ref(s_problem, x) == ref(ap_problem, the_ap))),
                {"assignment_problems": lambda st, x: x == the_ap}], ("assignment_problems", the_ap)),
        ("removeAssignmentProblem, a TA's (nothing to keep)", (ASSIGNMENTS, "removeAssignmentProblem", ["if (kept) return", "await tx.delete(assignmentProblems).where(here);"]),
         lambda st: no_kept(st, lambda x: z3.And(has(st, s_assign, x), ref(s_assign, x) == ref(ap_assign, the_ap), ref(s_problem, x) == ref(ap_problem, the_ap))),
         [{"assignment_problems": lambda st, x: x == the_ap}], ("assignment_problems", the_ap)),
        ("deleteCourse (teachers only)", (COURSE, "deleteCourse", ["await tx.delete(submissions).where(inArray(submissions.assignmentId, owned.map((a) => a.id)));",
                                                                   "await tx.delete(courses).where(eq(courses.id, courseId));"]),
         None, [subs(lambda st, x: z3.And(has(st, s_assign, x), ref(a_course, ref(s_assign, x)) == c)), {"courses": lambda st, x: x == c}], ("courses", c)),
        ("deleteTestcase (its results keep their place, testcase_id NULL)", (WORKBENCH, "deleteTestcase", ["await tx.delete(testcases)"]),
         None, [{"testcases": lambda st, x: x == t}], ("testcases", t)),
        ("deleteSubtask (only an empty one)", (WORKBENCH, "deleteSubtask", ["return changeSubtasks(problemId, async (tx) => {", ".from(testcases)", "if (n > 0) return",
                                                                            "await tx.delete(subtasks).where(subtaskAt(problemId, name));"]),
         lambda st: z3.ForAll([a_case], z3.Implies(z3.And(st["alive"]["testcases"](a_case), has(st, t_subtask, a_case)), ref(t_subtask, a_case) != g)),
         [{"subtasks": lambda st, x: x == g}], ("subtasks", g)),
    ]

    def no_kept(st, which):
        x = z3.Const("x", S["submissions"])
        return z3.ForAll([x], z3.Implies(z3.And(st["alive"]["submissions"](x), which(x)), z3.Not(kept(x))))

    def unused(st, problem):
        x = z3.Const("x", S["assignment_problems"])
        return z3.ForAll([x], z3.Implies(st["alive"]["assignment_problems"](x), ref(ap_problem, x) != problem))

    # Practice runs have no assignment (a CHECK constraint), and checks of the reference
    # are inserted without one: only kept submissions belong to an assignment.
    practice_check = "NOT ${t.practice} OR ${t.assignmentId} IS NULL"
    check_insert = body(WORKBENCH, "queueCheck") or ""
    schema_ts = source("web/src/db/schema.ts")
    if practice_check not in schema_ts or "checkRevision: problem.judgeRevision" not in source(WORKBENCH) or not check_insert or "assignmentId" in check_insert:
        fail("only kept submissions have an assignment: the CHECK constraint or the check insert changed")
    x = z3.Const("x", S["submissions"])
    s0 = m.state("app")
    base = [m.intact(s0), *m.facts(s0), z3.ForAll([x], z3.Implies(z3.Not(kept(x)), z3.Not(s0["has"][s_assign["name"]](x))))]

    if "db.transaction(" not in (body(WORKBENCH, "changeSubtasks") or ""):
        fail("changeSubtasks no longer runs in a transaction")
    missing = []
    for name, (path, fn, needles), guard, statements, (table, target) in ops:
        text = body(path, fn)
        lost = "function" if text is None else in_order(text, needles)
        if lost is None and not any(way in text for way in ("transaction(", "tx: Tx", "changeSubtasks(")):
            lost = "a transaction"
        if lost:
            missing.append(f"{path} {fn}: {lost}")
            continue
        s1, ok, defs = m.transaction(s0, statements)
        pre = base + ([guard(s0)] if guard else [])
        # Not vacuous: there are states where the target exists and the check lets it go.
        vacuous = z3.Solver()
        vacuous.add(*pre, *defs, s0["alive"][table](target))
        if vacuous.check() != z3.sat:
            fail(f"{name}: no state to start from (the assumptions contradict each other)")
            continue
        prove(f"{name}: never refused, takes all that hangs on it, nothing dangling",
              z3.Implies(z3.And(*pre, *defs), z3.And(ok, z3.Not(s1["alive"][table](target)), m.intact(s1))))
    if missing:
        fail("the code no longer matches:\n              " + "\n              ".join(missing))

    # Without the deletes before it, the database refuses: rolled back whole, nothing half done.
    s1, ok, defs = m.transaction(s0, [{"problems": lambda st, x: x == p}])
    y = z3.Const("y", S["submissions"])
    counterexample("deleting a problem without its submissions first: refused (and rolled back), not orphaned",
                   z3.And(*base, *defs, s0["alive"]["submissions"](y), ref(s_problem, y) == p, s0["alive"]["problems"](p), z3.Not(ok)), show=[])

    # Every delete of a table a foreign key can refuse (restrict, or a cascade into one) is one of those.
    risky = {e["parent"] for e in m.edges if e["on_delete"] in ("restrict", "no action")}
    while True:
        more = {e["parent"] for e in m.edges if e["on_delete"] == "cascade" and e["child"] in risky} - risky
        if not more:
            break
        risky |= more
    camel = lambda t: re.sub(r"_(\w)", lambda g: g.group(1).upper(), t)
    covered = {(path, fn) for _, (path, fn, _), *_ in ops}
    stray = []
    for path in sorted(p for d in ("web/src", "worker/src") for p in (ROOT / d).rglob("*") if p.suffix in (".ts", ".tsx", ".rs")):
        rel = str(path.relative_to(ROOT))
        text = path.read_text()
        for tbl in risky:
            for hit in re.finditer(rf"\.delete\(\s*{camel(tbl)}\s*\)|DELETE\s+FROM\s+{tbl}\b", text):
                fn = re.findall(r"^(?:export )?async function (\w+)\(", text[: hit.start()], re.M)
                if not fn or (rel, fn[-1]) not in covered:
                    stray.append(f"{rel}: {fn[-1] if fn else '?'} deletes {tbl}")
    if stray:
        fail("deletes of tables a foreign key can refuse, not modelled: " + "; ".join(stray))
    else:
        print(f"  checked     every delete of {', '.join(sorted(risky))} in the web and the worker is one of the above")


# ── 4. Leftovers that no owner takes away ─────────────────────────────────────

def leftovers():
    print("4. tables cleaned by expiry, not by an owner (Z3)")
    # Swept on write: each write at `now` also removes the rows older than now − W (before
    # or after it, in the same request). Then every row is within W of the last write.
    rows = z3.Array("rows", z3.IntSort(), z3.BoolSort())
    last, now, W = z3.Ints("last now W")
    x = z3.Int("x")
    inv = lambda r, l: z3.ForAll([x], z3.Implies(r[x], z3.And(l - W <= x, x <= l)))
    swept = z3.Lambda([x], z3.And(z3.Or(rows[x], x == now), x >= now - W))
    prove("swept on write: every row is from the W before the last write (any write order, any times)",
          z3.Implies(z3.And(W >= 0, inv(rows, last), now >= last), inv(swept, now)))

    session = source("web/src/lib/session.ts")
    throttle = source("web/src/lib/throttle.ts")
    submit = source("web/src/app/(app)/problems/[id]/actions.ts")
    reset = source("web/src/app/reset/actions.ts")
    accounts = source("web/src/app/dashboard/accounts/actions.ts")
    instances = [
        ("revoked_sessions", "7 days", "at each logout", session,
         ["insert(revokedSessions)", "await db.delete(revokedSessions).where(lt(revokedSessions.expiresAt, sql`now()`));"]),
        ("login_throttles", f"{number(throttle, r'WINDOW_MINUTES = (\d+)')} minutes", "at each password attempt", throttle,
         ["await db.delete(loginThrottles).where(lt(loginThrottles.startedAt, windowStart));", "insert(loginThrottles)"]),
        ("submit_keys", "1 day", "after each submit (a failed sweep waits for the next)", submit,
         ['const KEY_KEPT = "1 day";', "await db.delete(submitKeys).where(lt(submitKeys.createdAt, sql`now() - ${KEY_KEPT}::interval`))"]),
    ]
    for table, w, when, text, needles in instances:
        lost = in_order(text, needles)
        if lost:
            fail(f"{table}: the sweep changed ({lost})")
        else:
            print(f"              {table}: rows from the last {w} only, swept {when}")

    ttl = number(reset, r"MAIL_TTL_MINUTES = (\d+)")
    gap = number(reset, r"RESEND_COOLDOWN_MINUTES = (\d+)")
    lost = in_order(reset, ["await tx.delete(passwordResets).where(and(eq(passwordResets.userId, user.id), lt(passwordResets.expiresAt, sql`now()`)));",
                            "if (recent) return false;", "await tx.insert(passwordResets)"])
    lost = lost or in_order(accounts, ["await tx.delete(passwordResets).where(and(eq(passwordResets.userId, userId), eq(passwordResets.emailed, false)));",
                                       "await tx.insert(passwordResets)"])
    if lost:
        fail(f"password_resets: the sweep or the cooldown changed ({lost})")
        return
    most = ttl // gap + 1
    ts = z3.Ints(" ".join(f"t{i}" for i in range(most + 1)))
    spaced = lambda k: z3.And([ts[i + 1] - ts[i] >= gap for i in range(k - 1)] + [ts[k - 1] - ts[0] <= ttl])
    prove(f"password_resets, mailed: at most {most} per account ({ttl}-minute links, {gap} minutes apart, expired swept first)",
          z3.Not(spaced(most + 1)))
    counterexample(f"... and {most} can be there", spaced(most), show=ts[:most])
    print("              made by a teacher: one per account (the previous one deleted in the same transaction)")


# ── 5. go-judge's file store ──────────────────────────────────────────────────

GO_JUDGE = {
    "worker/src/judge.rs": ["impl Drop for CachedExe", "gj.delete_file(&base, &id)", "let names = build.left();",
                            "clock_limit: cpu * 3 + SEC", "clock_limit: 30 * SEC"],
    "worker/src/gojudge.rs": ['if fed.status != "Accepted" {', "self.delete_file(base_url, id)"],
    "web/src/lib/sample-test.ts": ["} finally {", "for (const id of ids) if (id) await deleteCachedFile(base, id);"],
    "web/src/lib/go-judge.ts": ['if (fed.status !== "Accepted") {', "await deleteCachedFile(base, id)"],
}
TICK = 600  # seconds


def longest_holds():
    """How long a client can hold compiled files, in seconds: every request to go-judge
    gives up after its clock limit plus a margin, and judging is one request per case."""
    judge = source("worker/src/gojudge.rs")
    web = source("web/src/lib/go-judge.ts")
    tests = source("web/src/lib/sample-test.ts")
    limits = source("web/src/app/dashboard/problems/constants.ts")
    cases = number(limits, r"TESTCASES_MAX = (\d+)")
    cpu = number(limits, r"TIME_LIMIT_MS = \{[^}]*max: ([\d_]+)") / 1000
    overhead = number(judge, r"RUN_OVERHEAD: Duration = Duration::from_secs\((\d+)\)")
    margin = number(web, r"RESPONSE_MARGIN_MS = ([\d_]+)") / 1000
    safety = number(tests, r"SAFETY_CLOCK_SECONDS = (\d+)")
    worker = cases * (cpu * 3 + 1 + overhead)
    webtest = cases * (safety + margin)
    return worker, webtest, cases, cpu, overhead


def tlc(work, consts, invariants, expected, what):
    global failed
    cfg = "CONSTANTS " + " ".join(f"{k} = {v}" for k, v in consts.items()) + "\nSPECIFICATION Spec\n"
    (work / "MC.cfg").write_text(cfg + f"INVARIANTS {' '.join(invariants)}\n")
    out = subprocess.run(["java", "-XX:+UseParallelGC", "-cp", str(JAR), "tlc2.TLC", "-config", "MC.cfg", "-workers", "auto",
                          "-deadlock", "-metadir", str(work / "meta"), "GoJudgeFiles.tla"],
                         cwd=work, capture_output=True, text=True).stdout
    shutil.rmtree(work / "meta", ignore_errors=True)
    states = (re.findall(r"([\d,]+) distinct states found, 0 states left on queue", out) or ["?"])[-1]
    broken = re.search(r"Invariant (\w+) is violated", out)
    broken = broken.group(1) if broken else None
    ok = "Model checking completed. No error has been found." in out
    if expected == "pass" and ok:
        print(f"  proved      {what} ({states} states)")
    elif expected != "pass" and broken == expected:
        steps = [a for a in re.findall(r"^State \d+: <(\w+)", out, re.M) if a != "Initial"]
        print(f"  reproduced  {what}\n              {' → '.join(steps)}")
    else:
        failed += 1
        print(f"  FAILED      {what} (expected {expected}, got {broken or ('pass' if ok else 'an error')})")
        print("\n".join(out.splitlines()[-30:]))


def go_judge_files():
    print("5. compiled programs in go-judge's file store, outside the database (TLC on GoJudgeFiles.tla)")
    missing = [f"{f}: {n}" for f, needles in GO_JUDGE.items() for n in needles if n not in source(f)]
    m = re.search(r"-file-timeout=(\d+)h", source("worker/go-judge.Dockerfile"))
    if missing or not m:
        fail("the code no longer matches the model:\n              " + "\n              ".join(missing or ["-file-timeout"]))
        return
    ttl = int(m.group(1)) * 3600
    worker, webtest, cases, cpu, overhead = longest_holds()
    hold = max(worker, webtest)
    print(f"              longest hold: {cases} cases × ({cpu:g} s × 3 + 1 s + {overhead} s) = {worker / 3600:.2f} h"
          f" (測試 {webtest / 3600:.2f} h); go-judge deletes files after {ttl // 3600} h")
    if ttl % TICK:
        sys.exit("-file-timeout isn't a whole number of ticks")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        shutil.copy(HERE / "GoJudgeFiles.tla", work)
        small = {"Clients": "{1, 2}", "TTL": 3, "MaxHold": 2, "MaxTime": 3, "Files": 3}
        off = {"LoseAnswer": "FALSE", "FailFree": "FALSE", "Crash": "FALSE", "Sweep": "FALSE"}
        tlc(work, small | off, ["TypeOK", "NoOrphan"], "pass",
            "nothing going wrong: every compiled file is freed, judging ok or not (no expiry needed)")
        for flag, what in [("LoseAnswer", "the answer to a compile is lost (the client stopped waiting)"),
                           ("FailFree", "the DELETE fails"), ("Crash", "the process dies holding ids")]:
            tlc(work, small | off | {flag: "TRUE"}, ["NoOrphan"], "NoOrphan", f"{what}: an orphan in go-judge")
        real = {"Clients": "{1, 2}", "TTL": ttl // TICK, "MaxHold": math.ceil(hold / TICK), "MaxTime": ttl // TICK + 2, "Files": 2}
        on = {"LoseAnswer": "TRUE", "FailFree": "TRUE", "Crash": "TRUE", "Sweep": "TRUE"}
        tlc(work, real | on, ["TypeOK", "OrphansExpire", "NeverSweptInUse"], "pass",
            f"all of it, with -file-timeout: every orphan gone within {ttl // 3600} h, and no file taken while judging needs it")
        tlc(work, real | on | {"MaxHold": ttl // TICK}, ["NeverSweptInUse"], "NeverSweptInUse",
            f"if judging could take {ttl // 3600} h, the expiry would take its program mid-judging")


def main():
    if not JAR.exists():
        sys.exit(f"tla2tools.jar not found at {JAR} (see the top of outage.py)")
    tables, fks, columns = check_schema(load_schema())
    m = Model(tables, fks, columns)
    any_delete(m)
    app_deletes(m)
    leftovers()
    go_judge_files()
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)
    done()


if __name__ == "__main__":
    main()
