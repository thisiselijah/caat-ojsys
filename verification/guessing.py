"""Runs TLC on Guessing.tla: guessing a password at the login form, with any number of
requests at once; whether it can lock the owner out; whether it tells which accounts exist.

    python3 guessing.py

"proved": TLC checked every state. "reproduced": a deliberately broken variant breaks the
property it should (so the checks can tell), or what the model shows isn't covered.
"""

import re

from common import number, source
import tlc

THROTTLE, LOGIN = "web/src/lib/throttle.ts", "web/src/app/actions/auth.ts"

ANCHORS = {
    THROTTLE: [
        "await db.delete(loginThrottles).where(lt(loginThrottles.startedAt, windowStart));",   # Sweep
        ".onConflictDoUpdate({",                                                               # Count: one statement
        "set: { attempts: sql`least(${loginThrottles.attempts} + 1, ${MAX_ATTEMPTS + 1})` },",
        "return row.attempts <= MAX_ATTEMPTS;",
        "device: (id: string) => `device:${id}`,",
    ],
    LOGIN: [
        "const key = device ? throttleKeys.device(device) : user ? throttleKeys.user(user.id) : throttleKeys.unknown(account);",
        "if (!(await allowAttempt(key))) return { error: LOCKED_MESSAGE, account };",
        # an unknown account costs a hash comparison too, and gets the same answer
        "const ok = await verifyPassword(password, user?.password ?? (await getDummyHash()));",
        "if (!user || !ok) {\n    return { error: GENERIC_ERROR, account };",
        "await clearAttempts(key);",
    ],
    "web/src/lib/session.ts": [
        # a device cookie: signed with a key of its own, for this user and password only
        'const getDeviceKey = () => new Uint8Array(createHmac("sha256", getSecret()).update("device").digest());',
        "return payload.deviceOf === user.id && payload.version === user.sessionVersion ? (payload.jti ?? null) : null;",
    ],
}

BASE = dict(Max=3, Window=2, MaxTime=6, Par=3, OwnerNew=0, Design='"now"')
SMALL = dict(Max=2, Window=2, MaxTime=5, Par=2, OwnerNew=0, Design='"now"')
SAFE = ["MaxPerRow", "RowsPerWindow", "OwnerKeepsDevice"]

RUNS = [
    (BASE, SAFE + ["NoEnumeration"], "pass",
     "3 guesses at once, any timing, the owner signing in on their device: at most Max compared per window, "
     "the owner never locked out of it, the answers the same whether or not the account exists"),
    ({**BASE, "OwnerNew": 2}, SAFE, "pass",
     "... and the owner signing in from new browsers: still at most Max per window, plus Max each time"),
    ({**SMALL, "Design": '"readThenWrite"'}, ["MaxPerRow"], "MaxPerRow",
     "the count read, then written back: parallel guesses get past the limit"),
    ({**SMALL, "Design": '"checkFirst"'}, ["MaxPerRow"], "MaxPerRow",
     "the password compared before the attempt is counted: every guess is compared"),
    ({**SMALL, "Design": '"sharedKey"'}, ["OwnerKeepsDevice"], "OwnerKeepsDevice",
     "one counter per account: the attacker locks the owner out"),
    ({**SMALL, "OwnerNew": 1}, ["NoEnumeration"], "NoEnumeration",
     "not covered: the owner signing in from a new browser meanwhile resets the count, which the attacker can notice"),
]


def row(text):
    f = dict(re.findall(r"(\w+) \|-> (\d+)", text or ""))
    return "無" if f.get("n", "0") == "0" else f"{f['n']} 次（{f['at']} 開始）"


def describe(action, v):
    phases = re.findall(r'phase \|-> "(\w+)"', v.get("req", ""))
    flying = [p for p in phases if p != "idle"]
    return (f"t={v.get('now')} | user 計數 {row(v.get('user'))} | device 計數 {row(v.get('device'))} | "
            f"不存在的帳號 {row(v.get('ghost'))} | 比對過的猜測 {v.get('checks')} | 進行中 {', '.join(flying) or '-'}")


def main():
    missing = [f"{f}: {n!r}" for f, needles in ANCHORS.items() for n in needles if n not in source(f)]
    login = source(LOGIN)
    if login.find("await allowAttempt(key)") > login.find("await verifyPassword("):
        missing.append(f"{LOGIN}: the attempt must be counted before the password is compared")
    tlc.anchors(missing)
    print("guessing: a password guessed at the login form (TLC)")
    tlc.check("Guessing", RUNS, describe)
    code = source(THROTTLE)
    most, window = number(code, r"const MAX_ATTEMPTS = (\d+);"), number(code, r"const WINDOW_MINUTES = (\d+);")
    print(f"  so: at most {most} guesses per {window} minutes, {most * (1 + 24 * 60 // window)} a day, per account "
          f"(and {most} more each time its owner signs in from a new browser)")
    tlc.done()


if __name__ == "__main__":
    main()
