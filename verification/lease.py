"""Leases of the judge worker (worker/src/main.rs, worker/src/db.rs) through database outages:
no live lease is ever taken over, however the database comes and goes. Taken over = the
reaper re-queues (counting an attempt) or gives up (SE) on a submission still being judged,
so an outage would cost a correct submission an attempt, or its verdict.

The worker that holds a lease, modelled from the code (times in seconds, real numbers):
  attempt 0   the claim: sent at a0; the server runs it at x0 <= a0 + Q (the claim's guard
              `now() <= to_timestamp(deadline)`); the reply comes by a0 + Q. Lease until x0 + L.
  attempt i   a heartbeat (keep_lease): sent H after the previous one ended; ends by a + Q
              (bounded(): QUERY_TIMEOUT). It may fail (any outage, of any length); a failed
              one is recorded at its end (LAST_FAILURE) and may still run on the server any
              time later, which only extends the lease. A successful one ran at x <= its end.
The heartbeat runs from the claim until the result is written back (handle(), write_back()).
The reaper, in the same process: at r0 it goes ahead only if nothing failed in (r0 - L, r0]
(db::failed_within); its statement runs at r with r0 <= r <= r0 + Q (its guard), and takes
the lease over if the lease ended before r.

Every database failure the adversary likes is allowed. Only the worker's own failures are
modelled: other queries failing only postpone the reaper more.
"""

import math

import z3

from common import counterexample, done, number, prove, source

main = source("worker/src/main.rs")
db = source("worker/src/db.rs")
L = number(main, r"const LEASE: Duration = Duration::from_secs\((\d+)\)")
H = number(main, r"const HEARTBEAT_INTERVAL: Duration = Duration::from_secs\((\d+)\)")
Q = number(db, r"const QUERY_TIMEOUT: Duration = Duration::from_secs\((\d+)\)")
# The code these rules rely on, as it is now.
assert "db::failed_within(LEASE)" in main, "the reaper no longer waits after a failed query"
assert db.count("now() <= to_timestamp($") == 3, "the claim and the two sweeps must be guarded"
assert "() = keep_lease(worker, job) =>" in main and "() = judge_and_report(" in main, \
    "the heartbeat must run until the result is written"

# A window this long before r0 decides the outcome; N attempts always reach past r0 from it
# (each attempt starts at least H after the one before).
W = L + 2 * (H + Q)
N = math.ceil(W / H) + 2
print(f"lease: L={L}s, heartbeat H={H}s, query timeout Q={Q}s; {N} attempts unrolled")

a = [z3.Real(f"a{i}") for i in range(N)]     # sent
e = [z3.Real(f"e{i}") for i in range(N)]     # ended, for the worker
x = [z3.Real(f"x{i}") for i in range(N)]     # ran on the server
ok = [z3.Bool(f"ok{i}") for i in range(N)]   # the worker got an answer in time
ran = [z3.Bool(f"ran{i}") for i in range(N)]  # the server ran it at all
from_claim = z3.Bool("from_claim")           # attempt 0 is the claim (else: some heartbeat)
r0, r = z3.Reals("r0 r")


def worker(claim_guard: bool):
    c = []
    for i in range(N):
        c += [a[i] <= e[i], e[i] <= a[i] + Q,
              z3.Implies(ok[i], z3.And(ran[i], a[i] <= x[i], x[i] <= e[i])),
              z3.Implies(z3.And(ran[i], z3.Not(ok[i])), x[i] >= a[i])]
        if i > 0:
            c.append(a[i] == e[i - 1] + H)
    # The claim succeeded (the worker holds the job); otherwise attempt 0 is a heartbeat
    # that started long enough before r0.
    c.append(z3.If(from_claim, ok[0], a[0] <= r0 - W))
    if claim_guard:
        c.append(z3.Implies(from_claim, x[0] <= a[0] + Q))
    c += [a[0] <= r0, r0 <= e[N - 1]]  # the unrolled attempts cover r0
    c.append(z3.Implies(from_claim, x[0] <= r))  # a lease only exists once claimed
    return c


def reaper(gate: bool, guard: bool):
    c = [r0 <= r]
    if gate:  # nothing of ours failed in (r0 - L, r0]
        c += [z3.Not(z3.And(z3.Not(ok[i]), e[i] <= r0, e[i] > r0 - L)) for i in range(N)]
    if guard:
        c.append(r <= r0 + Q)
    return c


# The lease is still ours at r: some claim or renew ran at most L before r.
alive = z3.Or([z3.And(ran[i], x[i] <= r, r <= x[i] + L) for i in range(N)])



def story(m):
    """A counterexample, as times relative to the sweep's decision (r0 = 0)."""
    if m is None:
        return
    t = lambda v: float(m.eval(v - r0, model_completion=True).as_fraction())
    runs = [t(x[i]) for i in range(N) if z3.is_true(m.eval(ran[i], model_completion=True))]
    fails = [t(e[i]) for i in range(N) if z3.is_false(m.eval(ok[i], model_completion=True))]
    last = max((v for v in runs if v <= t(r)), default=None)
    extended = (f"lease last extended at {last:+.0f} s (so until {last + L:+.0f} s)" if last is not None
                else f"lease last extended before {t(a[0]):+.0f} s")
    print(f"              {extended}; "
          f"the worker's queries failed at {', '.join(f'{v:+.0f}' for v in fails) or 'none'} s; "
          f"the sweep ran at {t(r):+.0f} s")


# Not vacuous: the premises allow an outage inside the window and a sweep after it.
counterexample("the model allows outages and late sweeps (the proof is not vacuous)",
               z3.And(worker(True) + reaper(True, True)
                      + [z3.Or([z3.And(z3.Not(ok[i]), e[i] > r0 - L - Q) for i in range(N)]), r > r0]), show=[])
prove("no live lease is taken over, whatever the outages (failed_within gate + statement guards)",
      z3.Implies(z3.And(worker(True) + reaper(True, True)), alive))
story(counterexample("before: no gate, no guard",
                     z3.And(worker(True) + reaper(False, False) + [z3.Not(alive)]), show=[]))
story(counterexample("without the gate: an outage longer than the lease still costs an attempt",
                     z3.And(worker(True) + reaper(False, True) + [z3.Not(alive)]), show=[]))
story(counterexample("without the guard: a sweep held up in a paused database runs late",
                     z3.And(worker(True) + reaper(True, False) + [z3.Not(alive)]), show=[]))
done()
