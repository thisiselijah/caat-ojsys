"""The subtask each imported case goes to (web/src/app/(workbench)/dashboard/problems/[id]/
testcase-files.ts chosenSubtask, testcase-import.tsx).

  chosen(row) = typed for the row, if anything was (blank: in no subtask)
                else the subtask set for all, unless blank
                else what the file name suggests
Setting the one for all forgets what was typed. Strings are an unknown sort: only which are
equal, and which are blank, matters here (trim is not modelled).

Safety: a case never goes to a subtask the row doesn't show; each step does what it says.
The claims are about any state, so they hold after any sequence of edits.
"""

import z3

from common import counterexample, done, prove, source

FILES = "web/src/app/(workbench)/dashboard/problems/[id]/testcase-files.ts"
FORM = "web/src/app/(workbench)/dashboard/problems/[id]/testcase-import.tsx"
for path, needles in {
    FILES: ["return typed ?? (forAll.trim() || suggestSubtask(name, existing));"],
    FORM: [
        "const shownSubtask = (name: string) => chosenSubtask(name, typed.get(name), forAll, subtasks);",
        "const subtaskOf = (name: string) => shownSubtask(name).trim();",
        "value={shownSubtask(c.name)}",
        "form.set(`subtask${i}`, subtaskOf(c.name));",
        "setForAll(e.target.value);\n              setTyped(new Map());",
        "setTyped(new Map(typed).set(c.name, e.target.value))",
    ],
}.items():
    for needle in needles:
        if needle not in source(path):
            raise SystemExit(f"{path} no longer matches the model: {needle}")

Name, Row = z3.DeclareSort("Name"), z3.DeclareSort("Row")
blank = z3.Const("blank", Name)
suggested = z3.Function("suggested", Row, Name)
has_typed = z3.Array("has_typed", Row, z3.BoolSort())
typed = z3.Array("typed", Row, Name)
none_typed = z3.K(Row, z3.BoolVal(False))
for_all, x = z3.Consts("for_all x", Name)
r, q = z3.Consts("r q", Row)


def chosen(row, has, text, everyone):
    return z3.If(has[row], text[row], z3.If(everyone != blank, everyone, suggested(row)))


now = lambda row: chosen(row, has_typed, typed, for_all)
after_all = lambda row: chosen(row, none_typed, typed, x)  # x set for all
after_row = lambda row: chosen(row, z3.Store(has_typed, q, True), z3.Store(typed, q, x), for_all)  # x typed for q

print("import_subtask: any files, names and earlier edits")
prove("setting one for all puts every case in it", z3.Implies(x != blank, after_all(r) == x))
prove("blanking it goes back to what the names suggest", z3.Implies(x == blank, after_all(r) == suggested(r)))
prove("untouched, the import is as before the field was there",
      z3.Implies(z3.And(for_all == blank, z3.Not(has_typed[r])), now(r) == suggested(r)))
prove("typing for a case puts it there, or in none if blank, whatever is set for all", after_row(q) == x)
prove("typing for a case leaves the others", z3.Implies(r != q, after_row(r) == now(r)))

# Why setting it forgets what was typed: kept, some cases would stay behind.
counterexample("if it kept what was typed, a case could stay out of the one set for all",
               z3.And(x != blank, chosen(r, has_typed, typed, x) != x), show=[])
done()
