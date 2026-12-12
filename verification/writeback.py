"""What the judge worker writes back about a claimed submission (worker/src/main.rs:
judge_and_report, write_back, charge), transcribed below. Keep them in step with the code.

  judge_and_report: how judging ended → the first report
    judged                    → Finish(verdict)
    shutdown                  → Requeue(refund)
    failed reading the db     → db answers ? charge : Requeue(refund)
    failed in the sandbox     → go-judge dropped mid-run or sandbox healthy ? charge : Requeue(refund)
  charge: last attempt ? Finish(SE) : Requeue(counted)
  write_back, every round:
    written                   → done
    failed, db unreachable    → shutting down ? give up : wait, same report again
    failed, db answers        → already charged, or a Requeue ? give up : report = charge, charged
  Giving up leaves the submission to the lease timeout, which counts the attempt (claim()
  counted it; only a refunded requeue or a verdict undoes that). The lease itself is never
  lost while the worker lives: verification/lease.py.

Proved for any K rounds, the database coming and going as it likes:
  - an outage never counts an attempt: what counts is earned (the part that failed was
    answering), or the worker was stopped while the database was down;
  - a verdict is never lost to an outage: written without anything earned → the verdict;
  - while the database stays down, the verdict is held, uncounted.
"""

import z3

from common import counterexample, done, prove, source

main = source("worker/src/main.rs")
# The rules transcribed here, as they are in the code.
for needle in ("if !db::reachable(&worker.pool).await {",
               "if charged || !matches!(report, Report::Finish(_)) {",
               "report = charge(job);",
               "!db::reachable(&worker.pool).await\n"):
    assert needle in main, f"worker/src/main.rs changed: {needle!r}"

K = 6
VERDICT, SE, REFUND, COUNTED = 0, 1, 2, 3  # Finish(verdict), Finish(SE), Requeue(refund), Requeue(counted)
JUDGED, SHUTDOWN, FAILED_DB, FAILED_SANDBOX = range(4)

ended = z3.Int("ended")
db_up_at_entry, sandbox_ok, dropped_mid, last_attempt = z3.Bools("db_up_at_entry sandbox_ok dropped_mid last_attempt")
written = [z3.Bool(f"written{i}") for i in range(K)]
db_up = [z3.Bool(f"db_up{i}") for i in range(K)]  # what the probe after a failed write finds
stop = [z3.Bool(f"stop{i}") for i in range(K)]


def charge():
    return z3.If(last_attempt, SE, COUNTED)


def run(new: bool):
    first = z3.If(ended == JUDGED, VERDICT,
            z3.If(ended == SHUTDOWN, REFUND,
            z3.If(ended == FAILED_DB,
                  z3.If(db_up_at_entry, charge(), REFUND) if new
                  else charge(),  # before: an empty sandbox URL read as "not an outage"
                  z3.If(z3.Or(dropped_mid, sandbox_ok), charge(), REFUND))))
    # Earned: the part that failed was answering.
    blamed = z3.Or(z3.And(ended == FAILED_DB, db_up_at_entry),
                   z3.And(ended == FAILED_SANDBOX, z3.Or(dropped_mid, sandbox_ok)))
    stopped_down = z3.BoolVal(False)
    report, charged, active, out = first, z3.BoolVal(False), z3.BoolVal(True), z3.IntVal(-1)
    for i in range(K):
        failed, up = z3.Not(written[i]), db_up[i]
        finish = z3.Or(report == VERDICT, report == SE)
        if new:
            wait = z3.And(failed, z3.Not(up), z3.Not(stop[i]))
            recharge = z3.And(failed, up, z3.Not(charged), finish)
            stopped_down = z3.Or(stopped_down, z3.And(active, failed, z3.Not(up), stop[i]))
        else:  # before: no probe; a failed Finish → retry_or_give_up, one more write
            wait = z3.BoolVal(False)
            recharge = z3.And(failed, z3.Not(charged), finish)
        out = z3.If(z3.And(active, written[i]), report, out)
        blamed = z3.Or(blamed, z3.And(active, failed, up))
        report, charged, active = (z3.If(z3.And(active, recharge), charge(), report),
                                   z3.Or(charged, z3.And(active, recharge)),
                                   z3.And(active, z3.Or(wait, recharge)))
    gave_up = z3.And(out == -1, z3.Not(active))
    counts = z3.Or(out == SE, out == COUNTED, gave_up)
    return dict(first=first, report=report, out=out, active=active, blamed=blamed,
                stopped_down=stopped_down, counts=counts)


domain = z3.And(0 <= ended, ended <= 3)
n = run(new=True)
down = z3.And([z3.And(z3.Not(written[i]), z3.Not(db_up[i]), z3.Not(stop[i])) for i in range(K)])
prove("an outage never counts an attempt: what counts was earned, or the worker was stopped meanwhile",
      z3.Implies(domain, z3.Implies(n["counts"], z3.Or(n["blamed"], n["stopped_down"]))))
prove("a verdict is never lost to an outage: written, nothing earned → the verdict",
      z3.Implies(z3.And(domain, ended == JUDGED, n["out"] != -1, z3.Not(n["blamed"])), n["out"] == VERDICT))
prove("while the database stays down, the verdict is held, uncounted",
      z3.Implies(z3.And(domain, ended == JUDGED, down), z3.And(n["active"], n["report"] == VERDICT)))

o = run(new=False)
bad = z3.And(o["counts"], z3.Not(o["blamed"]))
NAMES = {VERDICT: "the verdict", SE: "SE", REFUND: "a refunded requeue", COUNTED: "a counted requeue", -1: "nothing"}


def named(m, term):
    print(f"              → written: {NAMES[m.eval(term, model_completion=True).as_long()]}" if m else "")


named(counterexample("before: the database down while saving cost the verdict and an attempt",
                     z3.And(domain, ended == JUDGED, down, bad), show=[]), o["out"])
named(counterexample("before: the database down while loading the test data counted an attempt",
                     z3.And(domain, ended == FAILED_DB, z3.Not(db_up_at_entry), bad), show=[]), o["first"])
done()
