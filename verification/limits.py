"""The new-problem form (web/src/app/dashboard/problems/problem-form.tsx) against the
server check (parseProblem in actions.ts), with the real constants (constants.ts).

The browser lets an <input type="number" min max step> through only when
min <= v <= max and (v - min) is a multiple of step (step counts from min).
The server takes any whole number in [min, max]. They must accept the same values:
otherwise the form blocks a limit the server would take (the bug: step=100
refused 150 ms), or sends one it refuses.
"""

import z3

from common import counterexample, done, number, prove, source

constants = source("web/src/app/dashboard/problems/constants.ts")
form = source("web/src/app/dashboard/problems/problem-form.tsx")

t_min = number(constants, r"TIME_LIMIT_MS = \{ min: ([\d_]+)")
t_max = number(constants, r"TIME_LIMIT_MS = \{[^}]*max: ([\d_]+)")
m_min = number(constants, r"MEMORY_LIMIT_MB = \{ min: ([\d_]+)")
m_max = number(constants, r"MEMORY_LIMIT_MB = \{[^}]*max: ([\d_]+)")
# The step of each field as written in the form (no step attribute = 1).
time_field = form[form.index('name="timeLimitMs"') : form.index("/>", form.index('name="timeLimitMs"'))]
memory_field = form[form.index('name="memoryLimitMb"') : form.index("/>", form.index('name="memoryLimitMb"'))]
t_step = number(time_field, r"step=\{(\d+)\}") if "step=" in time_field else 1
m_step = number(memory_field, r"step=\{(\d+)\}") if "step=" in memory_field else 1


def browser_ok(v, lo, hi, step):
    return z3.And(lo <= v, v <= hi, (v - lo) % step == 0)


def server_ok(v, lo, hi):
    return z3.And(lo <= v, v <= hi)


v = z3.Int("v")
print(f"limits: time {t_min}–{t_max} ms step {t_step}, memory {m_min}–{m_max} MB step {m_step}")
prove("time limit: form and server accept the same whole numbers",
      z3.ForAll([v], browser_ok(v, t_min, t_max, t_step) == server_ok(v, t_min, t_max)))
prove("memory limit: form and server accept the same whole numbers",
      z3.ForAll([v], browser_ok(v, m_min, m_max, m_step) == server_ok(v, m_min, m_max)))
counterexample("before the fix (step=100): a limit the server takes that the form refuses",
               z3.And(server_ok(v, t_min, t_max), z3.Not(browser_ok(v, t_min, t_max, 100))))
done()
