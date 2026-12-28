"""Points of a submission and the one counted per problem (web/src/lib/scoring.ts pointsFor,
web/src/lib/grades.ts countedByProblem), transcribed below. Keep them in step with the code.

pointsFor(score, tally, mode), with groups that are earned whole or not at all:
  subtasks               → earned = the weights of those that ran and passed whole, whole = all weights
  no subtasks            → earned = cases passed, whole = cases (each a group of its own, weight 1)
  whole <= 0             → 0
  all_or_nothing         → score if earned == whole else 0
  proportional           → score * earned / whole
points() below takes earned and whole; "passed" and "total" are those, without subtasks.

countedByProblem: over the submissions in id order, only those that count (countsForGrade:
judged, and not a system error) take part.
  last (exams)     each one replaces the one before
  best (homework)  one replaces the chosen only with more points, or as many and a larger
                   share of cases passed (ties keep the earlier one)
"""

import z3

from common import done, prove, source

# The code transcribed: if one of these goes, the model is wrong.
for needle in [
    "export const subtaskPassed = (g: { passed: number; total: number }) => g.total > 0 && g.passed === g.total;",
    "const whole = grouped ? sumWeights(t.subtasks) : t.total;",
    "const earned = grouped ? sumWeights(t.subtasks.filter(subtaskPassed)) : t.passed;",
    "if (whole <= 0) return 0;",
    'return mode === "all_or_nothing" ? (earned === whole ? score : 0) : (score * earned) / whole;',
]:
    if needle not in source("web/src/lib/scoring.ts"):
        raise SystemExit(f"scoring.ts no longer matches the model: {needle}")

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

# Subtasks: K groups of cases, each earned only if all of its cases passed.
K = 4
print(f"scoring: {K} subtasks, any weights, cases and results")
w = [z3.Int(f"w{i}") for i in range(K)]
gp = [z3.Int(f"gp{i}") for i in range(K)]  # passed in the group
gp2 = [z3.Int(f"gq{i}") for i in range(K)]
gt = [z3.Int(f"gt{i}") for i in range(K)]  # run in the group
groups_ok = z3.And(score >= 0, score <= 1000,
                   *[z3.And(w[i] >= 1, w[i] <= 1000, gt[i] >= 0, gp[i] >= 0, gp[i] <= gt[i], gp2[i] >= gp[i], gp2[i] <= gt[i]) for i in range(K)])


def earned_by(passed_in):
    return z3.Sum([z3.If(z3.And(gt[i] > 0, passed_in[i] == gt[i]), w[i], 0) for i in range(K)])


whole = z3.Sum(w)
prove("what is earned is between nothing and the whole, so all that is proved above holds",
      z3.Implies(groups_ok, z3.And(earned_by(gp) >= 0, earned_by(gp) <= whole, whole > 0)))
prove("everything is earned exactly when every subtask ran and passed",
      z3.Implies(groups_ok, (earned_by(gp) == whole) == z3.And(*[z3.And(gt[i] > 0, gp[i] == gt[i]) for i in range(K)])))
prove("passing more cases never earns less",
      z3.Implies(groups_ok, earned_by(gp) <= earned_by(gp2)))
prove("special case: a subtask per case, all of one weight, is the share of cases passed",
      z3.Implies(z3.And(groups_ok, *[z3.And(gt[i] == 1, w[i] == w[0]) for i in range(K)]),
                 z3.And(earned_by(gp) == w[0] * z3.Sum(gp), whole == w[0] * z3.Sum(gt))))
one = z3.Int("weight")  # one subtask with every case of the problem
prove("special case: one subtask with every case is all-or-nothing",
      z3.ForAll([score, passed, total, one], z3.Implies(z3.And(sane, one >= 1, one <= 1000),
                points(score, z3.If(z3.And(total > 0, passed == total), one, 0), one, PROP) == points(score, passed, total, AON))))

# countedByProblem over N submissions of one problem, every combination of states.
N = 6
print(f"scoring, exams: the last of {N} submissions (every judging / SE / judged combination)")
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

print(f"scoring, homework: the best of {N} submissions (every judging / SE / passed / total combination)")
share = [z3.If(tot[i] > 0, z3.ToReal(pas[i]) / tot[i], z3.RealVal(0)) for i in range(N)]
best = z3.IntVal(-1)
for i in range(N):
    better = z3.Or(
        best == -1,
        z3.Or(*[z3.And(best == j, z3.Or(pts[i] > pts[j], z3.And(pts[i] == pts[j], share[i] > share[j]))) for j in range(i)]),
    )
    best = z3.If(z3.And(counts[i], better), z3.IntVal(i), best)
best_points = at(pts, best)
best_share = at(share, best)

prove("one is chosen iff some submission is judged and not a system error",
      z3.Implies(inputs_ok, (best >= 0) == z3.Or(*counts)))
prove("the chosen one is judged and not a system error",
      z3.Implies(z3.And(inputs_ok, best >= 0), at(counts, best)))
prove("no counting submission has more points than the chosen one",
      z3.Implies(z3.And(inputs_ok, best >= 0), z3.And(*[z3.Implies(counts[i], pts[i] <= best_points) for i in range(N)])))
prove("among those with as many points, none passed a larger share",
      z3.Implies(z3.And(inputs_ok, best >= 0),
                 z3.And(*[z3.Implies(z3.And(counts[i], pts[i] == best_points), share[i] <= best_share) for i in range(N)])))
prove("ties go to the earliest: no earlier counting one is just as good",
      z3.Implies(z3.And(inputs_ok, best >= 0),
                 z3.And(*[z3.Implies(z3.And(counts[i], i < best), z3.Or(pts[i] < best_points, z3.And(pts[i] == best_points, share[i] < best_share)))
                          for i in range(N)])))
done()
