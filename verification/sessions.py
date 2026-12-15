"""Runs TLC on Sessions.tla: a stolen login cookie, and the ways that shut it out
(logout, a new password, a reset link, a deleted account).

    python3 sessions.py

"proved": TLC checked every state. "reproduced": a deliberately broken variant breaks the
property it should (so the checks can tell), shown step by step.
"""

import re

from common import source
import tlc

SESSION, AUTH = "web/src/lib/session.ts", "web/src/lib/auth.ts"

# What the model stands for, in the code: if one of these goes, the model is wrong.
ANCHORS = {
    SESSION: [
        "const MAX_AGE_SECONDS = 7 * 24 * 60 * 60;",
        "const sid = randomUUID();",                                            # every login its own sid
        "{ userId: user.id, version: user.sessionVersion, sid } satisfies SessionPayload",
        ".setExpirationTime(`${MAX_AGE_SECONDS}s`)",                           # the cookie lives TTL
        'jwtVerify(token, getKey(), { algorithms: ["HS256"] })',                # signed, HS256 only
        "if (!secret || secret.length < 32)",
        # logout: remembered as long as the cookie lives; old rows swept
        ".values({ sid: session.sid, expiresAt: sql`now() + make_interval(secs => ${MAX_AGE_SECONDS})` })",
        "await db.delete(revokedSessions).where(lt(revokedSessions.expiresAt, sql`now()`));",
    ],
    AUTH: [
        "eq(users.id, session.userId),",                                        # a deleted account: no row
        "eq(users.sessionVersion, session.version),",
        "sql`NOT EXISTS (SELECT 1 FROM ${revokedSessions} WHERE ${revokedSessions.sid} = ${session.sid})`",
    ],
    "web/src/lib/set-password.ts": [
        "sessionVersion: sql`${users.sessionVersion} + 1`",
        "await tx.delete(passwordResets).where(eq(passwordResets.userId, userId));",
    ],
    "web/src/app/reset/actions.ts": [
        "const claimed = await tx.delete(passwordResets).where(valid).returning({ userId: passwordResets.userId });",
        "if (claimed.length === 0) return false;",
        "await setPassword(tx, reset.userId, hash);",
    ],
    "web/src/app/password/actions.ts": [
        "return setPassword(tx, me.id, hash);",
        "await createSession(user); // this browser stays signed in",
    ],
    # One clock: PostgreSQL runs on the same machine as the web app (ClockBack 0).
    "compose.yaml": ["image: postgres:17"],
}

BASE = dict(MaxTime=4, TTL=3, MaxSids=3, MaxLinks=2, ClockBack=0, Design='"now"')
SMALL = {**BASE, "TTL": 2}
ALL = ["TypeOK", "LoggedOutStaysOut", "NewPasswordEndsOthers", "DeletedStaysOut", "LinkOnce"]

RUNS = [
    (BASE, ALL, "pass",
     "the attacker holds every cookie the account ever got: after a logout, a new password or the account deleted, "
     "none of the old ones gets in; a reset link sets the password once"),
    ({**BASE, "Design": '"shortRevoke"'}, ["LoggedOutStaysOut"], "LoggedOutStaysOut",
     "a logout remembered for less time than the cookie lives: the copy gets in again"),
    ({**SMALL, "Design": '"noVersion"'}, ["NewPasswordEndsOthers"], "NewPasswordEndsOthers",
     "a new password that doesn't bump session_version: the old cookie stays in"),
    ({**SMALL, "Design": '"keepLinks"'}, ["LinkOnce"], "LinkOnce",
     "a new password that leaves the other reset links: an old link sets it again"),
    ({**SMALL, "Design": '"notOnce"'}, ["LinkOnce"], "LinkOnce",
     "a reset link looked up, then used (not deleted in the same step): two requests both use it"),
    ({**SMALL, "ClockBack": 2}, ["LoggedOutStaysOut"], "LoggedOutStaysOut",
     "not covered: the web server's clock set back (by more than the login lasted) once the logout is forgotten"),
]


def fields(record):
    return dict(re.findall(r"(\w+) \|-> (-?\w+)", record))


def describe(action, v):
    cookies = [fields(c) for c in re.findall(r"\[([^\[\]]*)\]", v.get("cookies", ""))]
    revoked = {f["sid"]: f["until"] for f in (fields(r) for r in re.findall(r"\[([^\[\]]*)\]", v.get("revoked", "")))}
    out = set(re.findall(r"\d+", v.get("loggedOut", "")))
    parts = []
    for c in cookies:
        tags = [f"到 {c['exp']}"]
        if c["sid"] in revoked:
            tags.append(f"登出記到 {revoked[c['sid']]}")
        elif c["sid"] in out:
            tags.append("登出紀錄已清掉")
        parts.append(f"cookie {c['sid']}（{', '.join(tags)}）")
    clock = f"DB={v.get('now')} web={v.get('web')}"
    links = [fields(l)["id"] for l in re.findall(r"\[([^\[\]]*)\]", v.get("links", ""))]
    used = re.findall(r"\d+", v.get("uses", ""))
    extra = f" | 密碼改過 {v.get('pw')} 次"
    if links or any(u != "0" for u in used):
        extra += f", 有效連結 {{{', '.join(links)}}}, 各連結用過 {'/'.join(used)} 次"
    return f"{clock} | " + ("; ".join(parts) or "-") + extra


def main():
    missing = [f"{f}: {n!r}" for f, needles in ANCHORS.items() for n in needles if n not in source(f)]
    tlc.anchors(missing)
    print("sessions: a stolen login cookie (TLC)")
    tlc.check("Sessions", RUNS, describe)
    tlc.done()


if __name__ == "__main__":
    main()
