"""Points of a submission and the best one per problem (web/src/lib/scoring.ts pointsFor,
web/src/lib/grades.ts bestByProblem), transcribed below. Keep them in step with the code.

pointsFor(score, passed, total, mode):
  total <= 0             → 0
  all_or_nothing         → score if passed == total else 0
  proportional           → score * passed / total

bestByProblem: over the finished submissions in id order, keep a new one only if
it has more points, or as many points and a larger share of cases passed.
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

# bestByProblem over N submissions of one problem, every combination of results.
N = 6
print(f"scoring: the best of {N} submissions (every finished / passed / total combination)")
fin = [z3.Bool(f"finished{i}") for i in range(N)]
pas = [z3.Int(f"passed{i}") for i in range(N)]
tot = [z3.Int(f"total{i}") for i in range(N)]
pts = [points(score, pas[i], tot[i], mode) for i in range(N)]
share = [z3.If(tot[i] > 0, z3.ToReal(pas[i]) / tot[i], z3.RealVal(0)) for i in range(N)]
inputs_ok = z3.And(score >= 0, score <= 1000, *[z3.And(tot[i] >= 0, tot[i] <= 100, pas[i] >= 0, pas[i] <= tot[i]) for i in range(N)])

# The fold, as in the code: chosen = -1 (none) or an index.
chosen = z3.IntVal(-1)
for i in range(N):
    better = z3.Or(
        chosen == -1,
        z3.Or(*[z3.And(chosen == j, z3.Or(pts[i] > pts[j], z3.And(pts[i] == pts[j], share[i] > share[j]))) for j in range(i)]),
    )
    chosen = z3.If(z3.And(fin[i], better), z3.IntVal(i), chosen)


def at(values, k):
    """values[k] for a symbolic k."""
    out = values[-1]
    for j in range(N - 2, -1, -1):
        out = z3.If(k == j, values[j], out)
    return out


best_points = at(pts, chosen)
best_share = at(share, chosen)
any_finished = z3.Or(*fin)
prove("one is chosen iff some submission is finished (judging ones never count)",
      z3.Implies(inputs_ok, (chosen >= 0) == any_finished))
prove("the chosen one is finished",
      z3.Implies(z3.And(inputs_ok, chosen >= 0), at(fin, chosen)))
prove("no finished submission has more points than the chosen one",
      z3.Implies(z3.And(inputs_ok, chosen >= 0), z3.And(*[z3.Implies(fin[i], pts[i] <= best_points) for i in range(N)])))
prove("among those with as many points, none passed a larger share",
      z3.Implies(z3.And(inputs_ok, chosen >= 0),
                 z3.And(*[z3.Implies(z3.And(fin[i], pts[i] == best_points), share[i] <= best_share) for i in range(N)])))
prove("ties go to the earliest: no earlier finished one is just as good",
      z3.Implies(z3.And(inputs_ok, chosen >= 0),
                 z3.And(*[z3.Implies(z3.And(fin[i], i < chosen), z3.Or(pts[i] < best_points, z3.And(pts[i] == best_points, share[i] < best_share)))
                          for i in range(N)])))
done()
