------------------------------ MODULE ExamClock ------------------------------
(***************************************************************************)
(* What an open page shows about the exam (not started, in the exam with   *)
(* the time left, over) against what the server knows, when nobody touches *)
(* the page: the timers a page arms when it is rendered, the refresh they  *)
(* ask for, the network going away, and the teacher moving the end.        *)
(*                                                                         *)
(* From the code:                                                          *)
(*  - web/src/app/(app)/refresh-at-exam-start.tsx: on the course list, a   *)
(*    course and an assignment page (Kind "aware"), one router.refresh()   *)
(*    when the soonest exam starts; other pages (Kind "other") have none.  *)
(*  - web/src/app/(app)/exam-countdown.tsx, in the banner on every page    *)
(*    during an exam: counts down the time left as of the render, and at   *)
(*    zero asks for one router.refresh().                                  *)
(* From the browser (seen on the test VM, 2026-12-22): a router.refresh()  *)
(* that can't reach the server turns into a full page load, which shows    *)
(* the browser's offline page; Chrome loads it again by itself once the    *)
(* network is back (AutoReload), other browsers may not.                   *)
(*                                                                         *)
(* Time is the order of events: the server's start and end, and the        *)
(* page's timers, which fire when the time they were set for has come.     *)
(* Run by verification/exam_clock.py.                                      *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Kind, AutoReload, MaxOutages, Moves

ASSUME Kind \in {"aware", "other"}
ASSUME AutoReload \in BOOLEAN
(* What the teacher may do to the end during the exam: "later", "sooner". *)
ASSUME Moves \subseteq {"later", "sooner"}

VARIABLES
    srv,      \* the server: "before" the exam, "during", "after"
    shows,    \* the page, as last rendered: "before", "during", "after", or "offline" (the browser's page)
    endAt,    \* during: when the page's countdown reaches zero, against the real end: "on", "early", "late"
    asked,    \* the countdown has asked for its one refresh
    net,      \* the network is there
    outages,  \* times it went away
    moved     \* the teacher moved the end

vars == <<srv, shows, endAt, asked, net, outages, moved>>

TypeOK ==
    /\ srv \in {"before", "during", "after"}
    /\ shows \in {"before", "during", "after", "offline"}
    /\ endAt \in {"on", "early", "late"}
    /\ asked \in BOOLEAN /\ net \in BOOLEAN
    /\ outages \in 0..MaxOutages /\ moved \in BOOLEAN

Init ==
    /\ srv = "before" /\ shows = "before"
    /\ endAt = "on" /\ asked = FALSE
    /\ net = TRUE /\ outages = 0 /\ moved = FALSE

(* The page asks the server again (router.refresh, or the browser loading it). *)
Render ==
    /\ IF net
          THEN /\ shows' = srv
               /\ endAt' = "on"         \* the time left as the server says now
               /\ asked' = FALSE        \* a new countdown
          ELSE /\ shows' = "offline"
               /\ UNCHANGED <<endAt, asked>>

Start ==
    /\ srv = "before" /\ srv' = "during"
    /\ UNCHANGED <<shows, endAt, asked, net, outages, moved>>

(* The real end. A page that showed the end "early" has already refreshed or  *)
(* is about to; one with the end "late" still counts down.                    *)
End ==
    /\ srv = "during" /\ srv' = "after"
    /\ UNCHANGED <<shows, endAt, asked, net, outages, moved>>

(* The teacher moves the end, once. Pages rendered before still count to the old end. *)
Move(m) ==
    /\ srv = "during" /\ ~moved /\ m \in Moves
    /\ moved' = TRUE
    /\ endAt' = IF shows = "during" THEN (IF m = "later" THEN "early" ELSE "late") ELSE endAt
    /\ srv' = IF m = "sooner" THEN "after" ELSE srv   \* sooner: ended now
    /\ UNCHANGED <<shows, asked, net, outages>>

(* Before the exam, on an "aware" page: its timer at the start (plus up to 2 s). *)
StartTimer ==
    /\ Kind = "aware" /\ shows = "before" /\ srv # "before"
    /\ Render
    /\ UNCHANGED <<srv, net, outages, moved>>

(* The countdown reaches zero: at the real end ("on", once the server has ended  *)
(* it), before it ("early"), or after it ("late", the server ended it sooner).   *)
CountdownZero ==
    /\ shows = "during" /\ ~asked
    /\ \/ endAt = "early"
       \/ endAt \in {"on", "late"} /\ srv = "after"
    \* router.refresh(): rendered again, a new countdown; or the browser's offline page
    /\ IF net THEN shows' = srv /\ endAt' = "on" /\ asked' = FALSE
              ELSE shows' = "offline" /\ endAt' = endAt /\ asked' = TRUE
    /\ UNCHANGED <<srv, net, outages, moved>>

(* Chrome loads its offline page again by itself once the network is back. *)
ReloadOffline ==
    /\ AutoReload /\ shows = "offline" /\ net
    /\ Render
    /\ UNCHANGED <<srv, net, outages, moved>>

NetDown ==
    /\ net /\ outages < MaxOutages
    /\ net' = FALSE /\ outages' = outages + 1
    /\ UNCHANGED <<srv, shows, endAt, asked, moved>>

NetUp ==
    /\ ~net /\ net' = TRUE
    /\ UNCHANGED <<srv, shows, endAt, asked, outages, moved>>

Next ==
    \/ Start \/ End \/ (\E m \in Moves : Move(m))
    \/ StartTimer \/ CountdownZero \/ ReloadOffline \/ NetDown \/ NetUp

(* The server's clock runs on, the network comes back, timers fire, Chrome reloads. *)
Spec ==
    /\ Init /\ [][Next]_vars
    /\ WF_vars(Start) /\ WF_vars(End) /\ WF_vars(NetUp)
    /\ WF_vars(StartTimer) /\ WF_vars(CountdownZero) /\ WF_vars(ReloadOffline)

(* Safety: the page never counts down time that is left when the exam is over. *)
HonestCountdown == ~(srv = "after" /\ shows = "during" /\ endAt = "late" /\ ~asked)

(* Liveness, without the student doing anything: once the exam has started the  *)
(* page doesn't stay at "not started" (it takes them in, or out if it's over),  *)
(* and once it is over the page shows it.                                       *)
IntoExam == (srv # "before" /\ shows = "before") ~> (shows # "before")
OutOfExam == (srv = "after") ~> (shows = "after")
=============================================================================
