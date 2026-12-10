"""Publishing a test case as a sample (web/src/app/(workbench)/dashboard/problems/[id]/actions.ts, setSample).

A tab shows each case as it was when the page was rendered, which may be out of
date: another tab (or another TA) can have changed it since. The tab shows
「取消」 for a sample and 「設為範例」 for a hidden case; clicking sends a request.

Old server (toggleSample): flip the stored value.   new = not stored
New server (setSample):    set what the button says. new = not shown

Safety: a case becomes public only when someone clicked 「設為範例」 (and confirmed).
"""

import z3

from common import counterexample, done, prove

stored, shown = z3.Bools("stored shown")  # True = public (a sample)


def old(stored, shown):
    return z3.Not(stored)


def new(stored, shown):
    return z3.Not(shown)


wants_public = z3.Not(shown)  # the button the tab showed: 「設為範例」 iff the case looked hidden

print("sample_toggle: one request against any stored state and any (stale) view")
counterexample(
    "old: 「取消」 in a stale tab publishes a case someone else hid",
    z3.And(z3.Not(wants_public), z3.Not(stored), old(stored, shown)),
)
prove(
    "new: the result is public only if the click asked for it",
    z3.ForAll([stored, shown], z3.Implies(new(stored, shown), wants_public)),
)
prove(
    "new: hidden → public only through 「設為範例」",
    z3.ForAll([stored, shown], z3.Implies(z3.And(z3.Not(stored), new(stored, shown)), wants_public)),
)
prove(
    "new: the same click twice is the same as once (double click, retry)",
    z3.ForAll([stored, shown], new(new(stored, shown), shown) == new(stored, shown)),
)

# Any number of clicks from any number of tabs: the claims above are about one
# request against an arbitrary state, so they hold after every request in any
# interleaving (induction on the number of requests). As an illustration, the
# shortest sequence with two tabs that shows the old bug:
print("sample_toggle: two tabs, three requests (bounded run of the old server)")
s0 = z3.Bool("s0")  # stored before
v1, v2, v3 = z3.Bools("tab1_view tab2_view tab1_view_again")
s1 = old(s0, v1)
s2 = old(s1, v2)
s3 = old(s2, v3)
# Tab 1 publishes a hidden case; tab 2, reloaded, hides it again; tab 1 still shows
# it public (as after its own click) and clicks 「取消」: the flip publishes it.
counterexample(
    "old: tab 1 publishes, tab 2 hides, tab 1 (stale) clicks 「取消」 → public",
    z3.And(z3.Not(s0), z3.Not(v1), v2 == s1, v3 == s1, s3),
)
n1 = new(s0, v1)
n2 = new(n1, v2)
n3 = new(n2, v3)
prove(
    "new: the same three clicks end hidden",
    z3.Implies(z3.And(z3.Not(s0), z3.Not(v1), v2 == n1, v3 == n1), z3.Not(n3)),
)
done()
