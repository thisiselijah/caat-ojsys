"""Points of a submission and the one counted per problem (web/src/lib/scoring.ts pointsFor,
web/src/lib/grades.ts lastByProblem), transcribed below. Keep them in step with the code.

pointsFor(score, passed, total, mode):
  total <= 0             → 0
  all_or_nothing         → score if passed == total else 0
  proportional           → score * passed / total

lastByProblem: over the submissions in id order, each one that counts (countsForGrade:
judged, and not a system error) replaces the one before.
"""

import z3

from common import done, prove

score, passed, total, passed2 = z3.Ints("score passed total passed2")
AON = z3.BoolVal(True)
PROP = z3.BoolVal(False)


def points(score, passed, total, all_or_nothing):
    return z3.If(
        total <= 0,
        z3.RealVal(0),
        z3.If(all_or_nothing, z3.If(passed == total, z3.ToReal(score), z3.RealVal(0)), z3.ToReal(score) * passed / total),
    )


# What the database and the forms guarantee: 0 <= score <= SCORE_MAX, 0 <= passed <= total.
sane = z3.And(score >= 0, score <= 1000, total >= 0, passed >= 0, passed <= total)
mode = z3.Bool("all_or_nothing")

print("scoring: one submission")
prove("0 <= points <= the problem's score",
      z3.ForAll([score, passed, total, mode], z3.Implies(sane, z3.And(points(score, passed, total, mode) >= 0, points(score, passed, total, mode) <= score))))
prove("all-or-nothing never gives more than proportional",
      z3.ForAll([score, passed, total], z3.Implies(sane, points(score, passed, total, AON) <= points(score, passed, total, PROP))))
prove("full points exactly when every case passed (problem with cases, score > 0)",
      z3.ForAll([score, passed, total, mode], z3.Implies(z3.And(sane, total > 0, score > 0),
                (points(score, passed, total, mode) == score) == (passed == total))))
prove("passing more cases never lowers the points",
      z3.ForAll([score, passed, passed2, total, mode],
                z3.Implies(z3.And(sane, passed2 >= passed, passed2 <= total),
                           points(score, passed, total, mode) <= points(score, passed2, total, mode))))
prove("a problem without cases earns nothing",
      z3.ForAll([score, passed, mode], points(score, passed, 0, mode) == 0))

# lastByProblem over N submissions of one problem, every combination of states.
N = 6
print(f"scoring: the counted one of {N} submissions (every judging / SE / judged combination)")
judged = [z3.Bool(f"judged{i}") for i in range(N)]  # not PENDING / JUDGING
se = [z3.Bool(f"se{i}") for i in range(N)]
pas = [z3.Int(f"passed{i}") for i in range(N)]
tot = [z3.Int(f"total{i}") for i in range(N)]
pts = [points(score, pas[i], tot[i], mode) for i in range(N)]
inputs_ok = z3.And(score >= 0, score <= 1000, *[z3.And(tot[i] >= 0, tot[i] <= 100, pas[i] >= 0, pas[i] <= tot[i]) for i in range(N)])
counts = [z3.And(judged[i], z3.Not(se[i])) for i in range(N)]  # countsForGrade

# The fold, as in the code: chosen = -1 (none) or an index.
chosen = z3.IntVal(-1)
for i in range(N):
    chosen = z3.If(counts[i], z3.IntVal(i), chosen)


def at(values, k):
    """values[k] for a symbolic k."""
    out = values[-1]
    for j in range(N - 2, -1, -1):
        out = z3.If(k == j, values[j], out)
    return out


prove("one is chosen iff some submission is judged and not a system error",
      z3.Implies(inputs_ok, (chosen >= 0) == z3.Or(*counts)))
prove("the chosen one is judged and not a system error",
      z3.Implies(z3.And(inputs_ok, chosen >= 0), z3.And(at(judged, chosen), z3.Not(at(se, chosen)))))
prove("no later submission counts: it is the last one",
      z3.Implies(z3.And(inputs_ok, chosen >= 0), z3.And(*[z3.Implies(i > chosen, z3.Not(counts[i])) for i in range(N)])))
prove("a judged, non-SE last submission is the chosen one, whatever its points",
      z3.Implies(z3.And(inputs_ok, counts[N - 1]), chosen == N - 1))
done()
