"""Runs TLC on SubmitAnswer.tla: the answer to a press of 提交 reaches the editor of the tab
it was pressed in, whichever tab gets it from the server, in every order the browser's event
dispatch and React's re-renders allow.

    python3 submit_answer.py     # a few seconds

"proved": TLC checked every state. "reproduced": the earlier editor breaks the check it
should, shown step by step (so the model can tell good from bad). Needs Java 11+ and
tla2tools.jar, as outage.py.
"""

import re
import sys

import tlc
from tlc import source

EDITOR = "web/src/app/(app)/problems/[id]/editor-panel.tsx"
LISTS = "web/src/lib/pending-submissions.ts"

# What the model stands for, in the code: if one of these goes, the model is wrong.
ANCHORS = {
    EDITOR: [
        "const takeAnswer = useEffectEvent(() => {",          # reads the latest myKey ...
        "const answer = readAnswers().find((a) => a.key === myKey);",
        "useEffect(() => onPendingChange(() => takeAnswer()), []);",  # ... from a listener added once
    ],
    LISTS: [
        "window.dispatchEvent(new Event(CHANGED));",     # this tab's writes: dispatched from script
        'window.addEventListener("storage", storage);',  # another tab's: the browser's storage event
    ],
    "web/src/components/pending-submissions.tsx": ["useSyncExternalStore(subscribe, snapshot"],  # re-renders
}

PROPS = ["TypeOK", "Answered", "NoLeftover", "OnlyReal"]


def design(d, **consts):
    return {**consts, "Design": f'"{d}"'}


RUNS = [
    (design("fixed", Via='{"thisTab", "otherTab"}', MaxRenders=3), PROPS, "pass",
     "now: either tab gets the answer, up to three other re-renders anywhere between tasks"),
    (design("old", Via='{"thisTab"}', MaxRenders=3), PROPS, "pass",
     "before, one tab: the answer came back to the tab it was pressed in, so it was shown"),
    (design("old", Via='{"otherTab"}', MaxRenders=0), ["Answered"], "Answered",
     "before, another tab gets the answer: the editor's listener is replaced mid-dispatch"),
    (design("stableDeps", Via='{"thisTab", "otherTab"}', MaxRenders=3), PROPS, "pass",
     "the old effect with stable deps would do too: the cause is the replaced listener"),
]


def names(text):
    return ", ".join(k if k != "editor" else f"editor#{g}" for k, g in re.findall(r'kind \|-> "(\w+)", gen \|-> (\d+)', text))


def describe(action, v):
    disp = v.get("disp", "")
    line = f"listeners=[{names(v.get('listeners', ''))}]"
    if "on |-> TRUE" in disp:
        clone = re.search(r"clone \|-> (<<.*?>>)", disp).group(1)
        line += (f" | {re.search(r'src \|-> \"(\w+)\"', disp).group(1)} event, copy=[{names(clone)}],"
                 f" next #{re.search(r'i \|-> (\d+)', disp).group(1)}")
    return line + f" | answer={v.get('answer')} shown={v.get('shown')}"


def main():
    editor, lists = source(EDITOR), source(LISTS)
    settle = lists[lists.find("export function settle("):]
    extra = []
    if editor.count("onPendingChange(") != 1:
        extra.append(f"{EDITOR}: onPendingChange( more than once (a listener the model doesn't know)")
    if not 0 <= settle.find("write(ANSWERS,") < settle.find("write(PENDING,"):
        extra.append(f"{LISTS}: settle no longer writes the answers before the pending list")
    tlc.anchored(ANCHORS, extra)
    print("提交's answer reaching the editor: two tabs, event dispatch and re-renders in every order (TLC)")
    tlc.check("SubmitAnswer", RUNS, describe)
    if tlc.failed:
        print(f"{tlc.failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
