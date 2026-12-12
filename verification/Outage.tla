------------------------------- MODULE Outage -------------------------------
(***************************************************************************)
(* The whole system through database outages: the student's browser tabs  *)
(* (submit, its retries, the submission list), the teacher's monitor, the  *)
(* server actions, the database coming and going, answers lost on the way, *)
(* and the judge worker. TLC checks every interleaving.                    *)
(*                                                                         *)
(* Design picks how submitting works, to compare:                          *)
(*   "old"        one request; no answer → "不確定是否已送出，沒有的話再按 *)
(*                一次" (web/src/app/(app)/problems/[id]/editor-panel.tsx  *)
(*                before), the list polled only while something is judging,*)
(*                the monitor and pages replaced by the error page         *)
(*   "retry"      the browser retries by itself, nothing else changed      *)
(*   "keyedRows"  retries carry a key, and the submission row stores it    *)
(*                (a unique column): a second row for a key is refused     *)
(*   "fixed"      every answer given for a key is stored with it, accepted *)
(*                or rejected (submit_keys), and all requests for a key    *)
(*                get that answer; plus the monitor, list and page fixes   *)
(*                                                                         *)
(* Modelled from the code: see verification/outage.py, which runs TLC.     *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets

CONSTANTS Tabs, Slots, MaxOutages, MaxLosses, Design

ASSUME Design \in {"old", "retry", "keyedRows", "fixed"}
(* Slots: requests of one tab for one press on the wire at once (a stale one the   *)
(* tab gave up on, and its retry). With two tabs both sending, one slot each still *)
(* puts a stale request next to a retry.                                           *)

Fixed   == Design = "fixed"
Retries == Design # "old"
Keyed   == Design \in {"keyedRows", "fixed"}

(* p1: the student presses 提交. p2: the same code pressed again, because    *)
(* the screen said to ("沒有的話再按一次提交"); only possible after "unsure". *)
Presses == {"p1", "p2"}
Req     == Tabs \X Presses \X Slots

(* Verdict of a submission row: 0 absent, 1 PENDING, 2 JUDGING, 3 final. *)
VARIABLES
    dbUp, outages, losses,
    ui,          \* what the editor says about a press
    owner,       \* the tab it was pressed in
    store,       \* presses still to be sent (fixed: localStorage, every tab sends them)
    wait,        \* requests a tab is waiting on
    srv,         \* the server's side of each request: it carries on when the tab gave up
    count,       \* submission rows made for a press
    key,         \* keyed designs: what the database recorded for the press's key
    verdict,     \* of the press's (first) row
    held,        \* judged, verdict held by the worker until the database is back
    view,        \* what each tab's submission list shows, per press
    stale,       \* the list says "無法更新"
    pollFailed,  \* the list's last refresh failed
    refresh,     \* old: the list reloads once after an answer to a submit
    page,        \* each tab: "ok" or "error" (the error page)
    mon,         \* the teacher's monitor: "ok", "dbDown" or "error"
    rejected     \* presses the editor has shown as rejected, ever

vars == <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key, verdict, held,
          view, stale, pollFailed, refresh, page, mon, rejected>>

Done == {"done_ok", "done_rej", "done_err"}

TypeOK ==
    /\ dbUp \in BOOLEAN /\ outages \in 0..MaxOutages /\ losses \in 0..MaxLosses
    /\ ui \in [Presses -> {"none", "sending", "waiting", "unsure", "accepted", "rejected"}]
    /\ owner \in [Presses -> Tabs \cup {"none"}]
    /\ store \subseteq Presses /\ wait \subseteq Req
    /\ srv \in [Req -> {"none", "recv", "dec_acc", "dec_rej"} \cup Done]
    /\ count \in [Presses -> 0..3] /\ key \in [Presses -> {"none", "acc", "rej"}]
    /\ verdict \in [Presses -> 0..3] /\ held \subseteq Presses
    /\ view \in [Tabs -> [Presses -> 0..3]] /\ stale \in [Tabs -> BOOLEAN]
    /\ pollFailed \in [Tabs -> BOOLEAN] /\ refresh \in [Tabs -> BOOLEAN]
    /\ page \in [Tabs -> {"ok", "error"}] /\ mon \in {"ok", "dbDown", "error"}
    /\ rejected \subseteq Presses

Init ==
    /\ dbUp = TRUE /\ outages = 0 /\ losses = 0
    /\ ui = [p \in Presses |-> "none"] /\ owner = [p \in Presses |-> "none"]
    /\ store = {} /\ wait = {} /\ srv = [r \in Req |-> "none"]
    /\ count = [p \in Presses |-> 0] /\ key = [p \in Presses |-> "none"]
    /\ verdict = [p \in Presses |-> 0] /\ held = {}
    /\ view = [t \in Tabs |-> [p \in Presses |-> 0]] /\ stale = [t \in Tabs |-> FALSE]
    /\ pollFailed = [t \in Tabs |-> FALSE] /\ refresh = [t \in Tabs |-> FALSE]
    /\ page = [t \in Tabs |-> "ok"] /\ mon = "ok" /\ rejected = {}

-----------------------------------------------------------------------------
(* The environment: the database fails and comes back; answers get lost.    *)

DbFails ==
    /\ dbUp /\ outages < MaxOutages
    /\ dbUp' = FALSE /\ outages' = outages + 1
    /\ UNCHANGED <<losses, ui, owner, store, wait, srv, count, key, verdict, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

DbBack ==
    /\ ~dbUp /\ dbUp' = TRUE
    /\ UNCHANGED <<outages, losses, ui, owner, store, wait, srv, count, key, verdict, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

-----------------------------------------------------------------------------
(* The browser.                                                             *)

FreeSlot(t, p) == {n \in Slots : srv[<<t, p, n>>] = "none" /\ <<t, p, n>> \notin wait}
Waiting(t, p) == \E n \in Slots : <<t, p, n>> \in wait

Press(t, p) ==
    /\ ui[p] = "none"
    /\ p = "p2" => ui["p1"] = "unsure"
    /\ \E n \in FreeSlot(t, p) :
        /\ wait' = wait \cup {<<t, p, n>>}
        /\ srv' = [srv EXCEPT ![<<t, p, n>>] = "recv"]
    /\ ui' = [ui EXCEPT ![p] = "sending"] /\ owner' = [owner EXCEPT ![p] = t]
    /\ store' = IF Retries THEN store \cup {p} ELSE store
    /\ UNCHANGED <<dbUp, outages, losses, count, key, verdict, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

(* No answer, or an error page instead of one. *)
Failed(p) ==
    IF ui[p] \in {"accepted", "rejected"} THEN ui
    ELSE [ui EXCEPT ![p] = IF Retries THEN "waiting" ELSE "unsure"]

(* The connection dropped: the tab stops waiting; the server may carry on. *)
Lose(t, p, n) ==
    /\ <<t, p, n>> \in wait /\ losses < MaxLosses
    /\ wait' = wait \ {<<t, p, n>>} /\ losses' = losses + 1
    /\ ui' = Failed(p)
    /\ refresh' = IF Retries THEN refresh ELSE [refresh EXCEPT ![t] = TRUE]
    /\ UNCHANGED <<dbUp, outages, owner, store, srv, count, key, verdict, held,
                   view, stale, pollFailed, page, mon, rejected>>

Deliver(t, p, n) ==
    LET r == <<t, p, n>> IN
    /\ r \in wait /\ srv[r] \in Done
    /\ wait' = wait \ {r} /\ srv' = [srv EXCEPT ![r] = "none"]
    /\ CASE srv[r] = "done_ok" ->
              /\ ui' = [ui EXCEPT ![p] = "accepted"] /\ store' = store \ {p}
              /\ UNCHANGED rejected
         [] srv[r] = "done_rej" ->
              /\ ui' = [ui EXCEPT ![p] = "rejected"] /\ store' = store \ {p}
              /\ rejected' = rejected \cup {p}
         [] srv[r] = "done_err" ->
              /\ ui' = Failed(p) /\ UNCHANGED <<store, rejected>>
    /\ refresh' = [refresh EXCEPT ![t] = TRUE]
    /\ UNCHANGED <<dbUp, outages, losses, owner, count, key, verdict, held,
                   view, stale, pollFailed, page, mon>>

(* An answer nobody waits for any more. *)
Discard(t, p, n) ==
    LET r == <<t, p, n>> IN
    /\ r \notin wait /\ srv[r] \in Done
    /\ srv' = [srv EXCEPT ![r] = "none"]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, count, key, verdict, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

(* Sends a press again. Fixed: from localStorage, by any open tab (on any page). *)
Retry(t, p) ==
    /\ Retries /\ p \in store /\ ui[p] = "waiting"
    /\ Fixed \/ owner[p] = t
    /\ ~Waiting(t, p)
    /\ \E n \in FreeSlot(t, p) :
        /\ wait' = wait \cup {<<t, p, n>>}
        /\ srv' = [srv EXCEPT ![<<t, p, n>>] = "recv"]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, count, key, verdict, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

(* The submission list. Old: only while something shows as judging, or once  *)
(* after a submit; a failed refresh leaves it as it was. Fixed: also slowly   *)
(* and on focus, and a failed refresh says so.                                *)
Poll(t) ==
    /\ Fixed \/ refresh[t] \/ \E p \in Presses : view[t][p] \in {1, 2}
    /\ IF dbUp
         THEN /\ view' = [view EXCEPT ![t] = verdict]
              /\ stale' = [stale EXCEPT ![t] = FALSE]
              /\ pollFailed' = [pollFailed EXCEPT ![t] = FALSE]
         ELSE /\ pollFailed' = [pollFailed EXCEPT ![t] = TRUE]
              /\ stale' = [stale EXCEPT ![t] = Fixed]
              /\ UNCHANGED view
    /\ refresh' = [refresh EXCEPT ![t] = FALSE]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key, verdict,
                   held, page, mon, rejected>>

Navigate(t) ==
    /\ page' = [page EXCEPT ![t] = IF dbUp THEN "ok" ELSE "error"]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key, verdict,
                   held, view, stale, pollFailed, refresh, mon, rejected>>

(* The error page retries by itself (components/error-view.tsx). *)
PageRetry(t) ==
    /\ Fixed /\ page[t] = "error" /\ dbUp
    /\ page' = [page EXCEPT ![t] = "ok"]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key, verdict,
                   held, view, stale, pollFailed, refresh, mon, rejected>>

(* The monitor refreshes every 5 s. Old: a failed refresh brings the error   *)
(* page, which stays. Fixed: the page renders "資料庫無法連線" instead.       *)
MonRefresh ==
    /\ Fixed \/ mon # "error"
    /\ mon' = IF dbUp THEN "ok" ELSE IF Fixed THEN "dbDown" ELSE "error"
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key, verdict,
                   held, view, stale, pollFailed, refresh, page, rejected>>

-----------------------------------------------------------------------------
(* The server action submitSolution: the checks (deadline, cooldown, queue,  *)
(* exam lock...), any of which may say no, then the write. A failed query    *)
(* ends the request with an error.                                           *)

Check(r) ==
    /\ srv[r] = "recv"
    /\ \/ ~dbUp /\ srv' = [srv EXCEPT ![r] = "done_err"]
       \/ dbUp /\ \E d \in {"dec_acc", "dec_rej"} : srv' = [srv EXCEPT ![r] = d]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, count, key, verdict, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

(* One transaction. keyedRows: a row for the key already there → that one.  *)
(* fixed: the key's row (submit_keys, primary key) is inserted first, so a  *)
(* concurrent request for it waits, then finds what was decided.            *)
Commit(r) ==
    LET p == r[2]
        acc == srv[r] = "dec_acc"
        new == [count EXCEPT ![p] = @ + 1]
        first == [verdict EXCEPT ![p] = IF count[p] = 0 THEN 1 ELSE @]
    IN
    /\ srv[r] \in {"dec_acc", "dec_rej"}
    /\ IF ~dbUp
         THEN srv' = [srv EXCEPT ![r] = "done_err"] /\ UNCHANGED <<count, key, verdict>>
       ELSE IF Design = "fixed" /\ key[p] # "none"
         THEN /\ srv' = [srv EXCEPT ![r] = IF key[p] = "acc" THEN "done_ok" ELSE "done_rej"]
              /\ UNCHANGED <<count, key, verdict>>
       ELSE IF Design = "keyedRows" /\ count[p] > 0
         THEN srv' = [srv EXCEPT ![r] = "done_ok"] /\ UNCHANGED <<count, key, verdict>>
       ELSE IF acc
         THEN /\ srv' = [srv EXCEPT ![r] = "done_ok"]
              /\ count' = new /\ verdict' = first
              /\ key' = IF Keyed THEN [key EXCEPT ![p] = "acc"] ELSE key
       ELSE /\ srv' = [srv EXCEPT ![r] = "done_rej"]
            /\ key' = IF Design = "fixed" THEN [key EXCEPT ![p] = "rej"] ELSE key
            /\ UNCHANGED <<count, verdict>>
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

-----------------------------------------------------------------------------
(* The worker (its own rules are proved in lease.py and writeback.py): it    *)
(* claims and writes only through the database, judges without it, and      *)
(* holds a verdict until it can write it.                                    *)

Claim(p) ==
    /\ dbUp /\ verdict[p] = 1 /\ verdict' = [verdict EXCEPT ![p] = 2]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key, held,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

Judge(p) ==
    /\ verdict[p] = 2 /\ p \notin held /\ held' = held \cup {p}
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key, verdict,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

WriteBack(p) ==
    /\ dbUp /\ p \in held
    /\ held' = held \ {p} /\ verdict' = [verdict EXCEPT ![p] = 3]
    /\ UNCHANGED <<dbUp, outages, losses, ui, owner, store, wait, srv, count, key,
                   view, stale, pollFailed, refresh, page, mon, rejected>>

-----------------------------------------------------------------------------

System ==
    \/ DbBack \/ MonRefresh
    \/ \E r \in Req : Check(r) \/ Commit(r) \/ Deliver(r[1], r[2], r[3]) \/ Discard(r[1], r[2], r[3])
    \/ \E t \in Tabs : Poll(t) \/ PageRetry(t) \/ \E p \in Presses : Retry(t, p)
    \/ \E p \in Presses : Claim(p) \/ Judge(p) \/ WriteBack(p)

(* What people and the outside world do: nobody has to. *)
World ==
    \/ DbFails
    \/ \E t \in Tabs : Navigate(t) \/ \E p \in Presses : Press(t, p)
    \/ \E r \in Req : Lose(r[1], r[2], r[3])

Next == System \/ World

Fairness ==
    /\ WF_vars(DbBack) /\ WF_vars(MonRefresh)
    /\ \A r \in Req : WF_vars(Check(r)) /\ WF_vars(Commit(r))
                     /\ WF_vars(Deliver(r[1], r[2], r[3])) /\ WF_vars(Discard(r[1], r[2], r[3]))
    /\ \A t \in Tabs : WF_vars(Poll(t)) /\ WF_vars(PageRetry(t))
                      /\ \A p \in Presses : WF_vars(Retry(t, p))
    /\ \A p \in Presses : WF_vars(Claim(p)) /\ WF_vars(Judge(p)) /\ WF_vars(WriteBack(p))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
(* Safety: true in every state.                                             *)

(* The code the student submitted once is one submission. *)
NoDuplicate == count["p1"] + count["p2"] <= 1

(* "已提交" only for what is in the database. *)
HonestAccepted == \A p \in Presses : ui[p] = "accepted" => count[p] > 0

(* "未送出：…" stays true: what was shown as rejected never gets in. *)
HonestRejected == \A p \in Presses : p \in rejected => count[p] = 0

(* The screen never leaves it to the student to work out whether it got in. *)
NeverUnsure == \A p \in Presses : ui[p] # "unsure"

(* A list that could not be refreshed says so. *)
HonestList == \A t \in Tabs : pollFailed[t] => stale[t]

(* The monitor shows the outage instead of an error page. *)
MonitorUp == mon # "error"

(* Liveness: once the database stays up.                                    *)

(* Every press gets a definite answer, without pressing again. *)
EveryPressAnswered == \A p \in Presses : (ui[p] # "none") ~> (ui[p] \in {"accepted", "rejected"})

(* Every submission gets its verdict, and every list shows it in the end. *)
AllJudgedAndShown ==
    <>[](\A p \in Presses : /\ count[p] > 0 => verdict[p] = 3
                            /\ \A t \in Tabs : view[t][p] = verdict[p] /\ ~stale[t])

(* Pages and the monitor come back without anyone doing anything. *)
PagesBack == <>[](\A t \in Tabs : page[t] = "ok")
MonitorBack == <>[](mon = "ok")

=============================================================================
