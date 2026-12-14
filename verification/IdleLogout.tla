----------------------------- MODULE IdleLogout -----------------------------
(***************************************************************************)
(* The idle logout (web/src/components/idle-logout.tsx): after Limit       *)
(* without mouse, keyboard, scroll or touch in any tab of the browser, a   *)
(* tab calls idleLogout (src/app/actions/auth.ts), which revokes the       *)
(* session on the server and clears the cookie; Warn before, the visible   *)
(* tab shows a countdown.                                                  *)
(*                                                                         *)
(* Time is in ticks of the visible tab's timer (setInterval(check, 1000)). *)
(* Every time is kept as an age, "ticks ago", capped where nothing tells   *)
(* the ages apart any more: the model is finite and time never stops.      *)
(*                                                                         *)
(* Each tab keeps `last` (its own last activity) and shares it through     *)
(* localStorage (`store`), at most once per Share: activity sooner than    *)
(* that after the tab's last write stays in the tab. A tab's idle time is  *)
(* min(last, store) ago. The visible tab checks every tick; hidden tabs    *)
(* whenever their throttled timers happen to fire.                         *)
(*                                                                         *)
(* A request to idleLogout carries the cookie of the moment it is sent.    *)
(* With a session in it, the server needs the database (revoked_sessions); *)
(* down, the action throws and nothing changes. A request can also be lost *)
(* (no network). Answered, it revokes the session, clears the cookie (the  *)
(* browser's, whatever it is by then) and sends that tab to the login      *)
(* page, where IdleLogout is gone; logging in mounts a new one (checked in *)
(* a browser, see docs/dev/testing.md).                                    *)
(*                                                                         *)
(* Design "old" is the code before the fix: a tab that has called          *)
(* idleLogout (done) never checks again, whatever came of the call.        *)
(* "fixed" is the code now: a call that fails, or is still unanswered      *)
(* after a while (RETRY_AFTER_MS), clears done, so the next check decides  *)
(* again; an unanswered one may still be answered later.                   *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Tabs,       \* the browser's tabs, e.g. {"t1", "t2"}
          Limit,      \* IDLE_LIMIT_MS, in ticks
          Warn,       \* IDLE_WARNING_MS
          Share,      \* SHARE_EVERY_MS
          MaxLogins,  \* logins in a behaviour, the first included
          MaxFaults,  \* database outages and lost requests, at most
          Design      \* "old" or "fixed"

ASSUME /\ Share >= 1 /\ Warn >= Share /\ Limit > Warn
       /\ MaxLogins >= 1 /\ Design \in {"old", "fixed"}

VARIABLES tab,           \* Tabs -> [view, done, last, shared, warn]
          store,         \* age of localStorage's oj:last-activity
          actAge,        \* the truth: ticks since the person last did anything (logging in included)
          front,         \* the tab on the screen
          frontChecked,  \* it has checked since the last tick
          frontAge,      \* ticks since it came to the front (capped at Warn)
          cookie,        \* the browser's session: 0 none, else the login's number
          live,          \* sessions the server accepts
          logins,        \* logins so far
          db,            \* "up" | "down"
          faults,        \* outages and lost requests so far
          reqs,          \* idleLogout calls on their way: [tab, sid]
          away,          \* the person has left, for good
          early,         \* ghost: the least actAge at which a logout was decided with a session
          unwarned,      \* ghost: a session's first logout was decided while the person looked at a tab without a countdown
          decided        \* ghost: sessions a logout has been decided for

vars == <<tab, store, actAge, front, frontChecked, frontAge, cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>

Views == {"closed", "login", "loading", "app"}
Min(a, b) == IF a < b THEN a ELSE b
Older(a, cap) == IF a + 1 >= cap THEN cap ELSE a + 1

\* A page with IdleLogout just mounted: touch() at mount, which writes localStorage (shared starts at 0, long ago).
Fresh == [view |-> "app", done |-> FALSE, last |-> 0, shared |-> 0, warn |-> FALSE]
LoginPage == [view |-> "login", done |-> FALSE, last |-> Limit, shared |-> Share, warn |-> FALSE]
Closed == [LoginPage EXCEPT !.view = "closed"]

Running(t) == tab[t].view = "app" /\ ~tab[t].done
\* lastActivity(): the later of the tab's own and the shared one.
Idle(t) == Min(tab[t].last, store)

-----------------------------------------------------------------------------
Init == /\ \E t \in Tabs : /\ tab = [u \in Tabs |-> IF u = t THEN Fresh ELSE Closed]
                           /\ front = t
        /\ store = 0 /\ actAge = 0
        /\ frontChecked = FALSE /\ frontAge = 0
        /\ cookie = 1 /\ live = {1} /\ logins = 1
        /\ db = "up" /\ faults = 0 /\ reqs = {}
        /\ away = FALSE /\ early = Limit /\ unwarned = FALSE /\ decided = {}

\* One tick. The visible tab's timer has fired in it (if IdleLogout runs there).
Tick == /\ Running(front) => frontChecked
        /\ tab' = [t \in Tabs |-> [tab[t] EXCEPT !.last = Older(@, Limit), !.shared = Older(@, Share)]]
        /\ store' = Older(store, Limit)
        /\ actAge' = Older(actAge, Limit)
        /\ frontAge' = Older(frontAge, Warn)
        /\ frontChecked' = FALSE
        /\ UNCHANGED <<front, cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>

\* Mouse, keys, scroll or touch in the visible tab: touch(). The listeners stay
\* after done, so a tab whose call is on its way still writes localStorage.
Activity == /\ ~away
            /\ tab[front].view = "app"
            /\ actAge' = 0
            /\ tab' = [tab EXCEPT ![front].last = 0, ![front].shared = IF @ >= Share THEN 0 ELSE @]
            /\ store' = IF tab[front].shared >= Share THEN 0 ELSE store
            /\ UNCHANGED <<front, frontChecked, frontAge, cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>

\* check(): the visible tab once a tick, a hidden one whenever.
Check(t) ==
  /\ Running(t)
  /\ t = front => ~frontChecked
  /\ frontChecked' = (frontChecked \/ t = front)
  /\ IF Idle(t) >= Limit
     THEN LET watched == frontAge >= Warn /\ (front = t \/ Running(front))
              \* The countdown on the screen, and long enough: the visible tab is idle too.
              warned == tab[front].warn /\ Idle(front) >= Limit - Share + 1
          IN /\ tab' = [tab EXCEPT ![t].done = TRUE]
             /\ reqs' = reqs \cup {[tab |-> t, sid |-> cookie]}
             /\ early' = IF cookie # 0 THEN Min(early, actAge) ELSE early
             \* A call tried again (design fixed) continues a decision: no new countdown.
             /\ unwarned' = (unwarned \/ (cookie # 0 /\ cookie \notin decided /\ watched /\ ~warned))
             /\ decided' = decided \cup {cookie}
     ELSE /\ tab' = [tab EXCEPT ![t].warn = (Idle(t) >= Limit - Warn)]
          /\ UNCHANGED <<reqs, early, unwarned, decided>>
  /\ UNCHANGED <<store, actAge, front, frontAge, cookie, live, logins, db, faults, away>>

\* The server answers: session revoked, cookie cleared, that tab to the login page.
Answer(r) ==
  /\ r \in reqs
  /\ r.sid = 0 \/ db = "up"          \* deleteSession needs the database only for a session
  /\ reqs' = reqs \ {r}
  /\ live' = live \ {r.sid}
  /\ cookie' = 0
  /\ tab' = IF tab[r.tab].view = "app" THEN [tab EXCEPT ![r.tab] = LoginPage] ELSE tab
  /\ UNCHANGED <<store, actAge, front, frontChecked, frontAge, logins, db, faults, away, early, unwarned, decided>>

\* The call fails: the database is down, or the request is lost.
FailWith(r) == /\ reqs' = reqs \ {r}
               /\ tab' = IF Design = "fixed" /\ tab[r.tab].view = "app"
                         THEN [tab EXCEPT ![r.tab].done = FALSE] ELSE tab
Refused(r) == /\ r \in reqs /\ r.sid # 0 /\ db = "down"
              /\ FailWith(r)
              /\ UNCHANGED <<store, actAge, front, frontChecked, frontAge, cookie, live, logins, db, faults, away, early, unwarned, decided>>
LostOne(r) == /\ r \in reqs /\ faults < MaxFaults
           /\ FailWith(r)
           /\ faults' = faults + 1
           /\ UNCHANGED <<store, actAge, front, frontChecked, frontAge, cookie, live, logins, db, away, early, unwarned, decided>>

\* fixed: no answer yet after RETRY_AFTER_MS; the request may still be answered.
GiveUp(r) == /\ Design = "fixed" /\ r \in reqs
             /\ tab[r.tab].view = "app" /\ tab[r.tab].done
             /\ tab' = [tab EXCEPT ![r.tab].done = FALSE]
             /\ UNCHANGED <<store, actAge, front, frontChecked, frontAge, cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>

DbDown == /\ db = "up" /\ faults < MaxFaults
          /\ db' = "down" /\ faults' = faults + 1
          /\ UNCHANGED <<tab, store, actAge, front, frontChecked, frontAge, cookie, live, logins, reqs, away, early, unwarned, decided>>
DbUp == /\ db = "down" /\ db' = "up"
        /\ UNCHANGED <<tab, store, actAge, front, frontChecked, frontAge, cookie, live, logins, faults, reqs, away, early, unwarned, decided>>

\* Logging in on a login page: the cookie is set, then the page with a new
\* IdleLogout mounts (other tabs may check in between). Answers arrive within
\* seconds, while logging in takes a person longer: none is on its way.
Login(t) == /\ ~away /\ t = front /\ tab[t].view = "login" /\ reqs = {} /\ logins < MaxLogins
            /\ logins' = logins + 1 /\ cookie' = logins + 1 /\ live' = live \cup {logins + 1}
            /\ actAge' = 0
            /\ tab' = [tab EXCEPT ![t].view = "loading"]
            /\ UNCHANGED <<store, front, frontChecked, frontAge, db, faults, reqs, away, early, unwarned, decided>>
Mount(t) == /\ tab[t].view = "loading"
            /\ tab' = [tab EXCEPT ![t] = IF cookie # 0 THEN Fresh ELSE LoginPage]
            /\ store' = IF cookie # 0 THEN 0 ELSE store
            /\ UNCHANGED <<actAge, front, frontChecked, frontAge, cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>

\* Opening the site in a tab (a page load is activity), closing one, switching.
Open(t) == /\ ~away /\ tab[t].view = "closed"
           /\ tab' = [tab EXCEPT ![t] = IF cookie # 0 THEN Fresh ELSE LoginPage]
           /\ store' = IF cookie # 0 THEN 0 ELSE store
           /\ actAge' = 0
           /\ front' = t /\ frontAge' = 0 /\ frontChecked' = FALSE
           /\ UNCHANGED <<cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>
Close(t) == /\ ~away /\ tab[t].view # "closed"
            /\ tab' = [tab EXCEPT ![t] = Closed]
            /\ UNCHANGED <<store, actAge, front, frontChecked, frontAge, cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>
Focus(t) == /\ ~away /\ front # t /\ tab[t].view # "closed"
            /\ front' = t /\ frontAge' = 0 /\ frontChecked' = FALSE
            /\ UNCHANGED <<tab, store, actAge, cookie, live, logins, db, faults, reqs, away, early, unwarned, decided>>
\* The person leaves the computer, the browser open.
Leave == /\ ~away /\ away' = TRUE
         /\ UNCHANGED <<tab, store, actAge, front, frontChecked, frontAge, cookie, live, logins, db, faults, reqs, early, unwarned, decided>>

Answered == \E r \in reqs : Answer(r)
Failed == \E r \in reqs : Refused(r)
Lost == \E r \in reqs : LostOne(r)
Waited == \E r \in reqs : GiveUp(r)

Next == \/ Tick \/ Activity \/ DbDown \/ DbUp \/ Leave
        \/ \E t \in Tabs : Check(t) \/ Login(t) \/ Mount(t) \/ Open(t) \/ Close(t) \/ Focus(t)
        \/ Answered \/ Failed \/ Lost \/ Waited


\* Time goes on, timers fire (hidden ones too, late), pages load, answers come
\* and the database comes back; outages and losses are bounded by MaxFaults.
Fairness == /\ WF_vars(Tick) /\ WF_vars(DbUp)
            /\ \A t \in Tabs : WF_vars(Check(t)) /\ WF_vars(Mount(t))
            /\ WF_vars(Answered)

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
TypeOK == /\ \A t \in Tabs : /\ tab[t].view \in Views /\ tab[t].done \in BOOLEAN
                             /\ tab[t].last \in 0..Limit /\ tab[t].shared \in 0..Share
          /\ store \in 0..Limit /\ actAge \in 0..Limit /\ front \in Tabs
          /\ cookie \in 0..MaxLogins /\ live \subseteq 1..MaxLogins /\ db \in {"up", "down"}

(* Never logged out with less than Limit since the last activity, in any   *)
(* tab. Expected to break: activity within Share of a tab's last write     *)
(* stays in that tab, and another one goes by the older time.              *)
NoEarlyExact == early >= Limit

(* ... but never more than that early: at least Limit - Share + 1 ticks,   *)
(* i.e. 10 minutes less under 5 seconds.                                   *)
NoEarlyBound == early >= Limit - Share + 1

(* The person looking at a tab of the site (for Warn at least) has the      *)
(* countdown on the screen when the logout comes, for Warn - Share + 1      *)
(* ticks at least (the visible tab checks every tick).                      *)
WarnedFirst == ~unwarned

(* The person leaves with the site open: the session ends, on the server   *)
(* too (a copy of the cookie stops working).                               *)
SessionOver == cookie = 0 \/ cookie \notin live
EndsWhenAway == (away /\ \E t \in Tabs : tab[t].view \in {"app", "loading"}) ~> SessionOver
=============================================================================
