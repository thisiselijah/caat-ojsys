------------------------------ MODULE Deadline ------------------------------
(***************************************************************************)
(* Submissions at the deadline, and the teacher moving it.                 *)
(*                                                                         *)
(* The rules (decided by the course's teacher, 2026-12-15):                *)
(*   1. A request the server got before the deadline counts.               *)
(*   2. After the teacher brings the end forward, what came in after the   *)
(*      new end doesn't count.                                             *)
(* And the exam's own: while it is open, only from the exam room (its      *)
(* allowed IPs, the latest login).                                         *)
(*                                                                         *)
(* One submission request goes through the submit action                   *)
(* (web/src/app/(app)/problems/[id]/actions.ts) in steps, each a database  *)
(* query at its own moment, with time passing in between:                  *)
(*   Arrive    the server gets it (getCurrentUser)                         *)
(*   Status    getSubmitTargets: is the assignment open?                   *)
(*   Lock      examLock: is an exam on? then only from the room            *)
(*   Record    the INSERT, with created_at                                 *)
(* Meanwhile the teacher may move the end (updateAssignment), to any time, *)
(* before now too. Grades are read at the end, with the end as it is then. *)
(* The assignment is an exam: open, and locked, from Start until End.      *)
(*                                                                         *)
(* Designs:                                                                *)
(*   "old"     the code before: each query asks now(); created_at is the   *)
(*             INSERT's now(); grades count every submission               *)
(*   "filter"  "old", and grades count created_at < ends_at only (the      *)
(*             obvious fix for rule 2)                                     *)
(*   "fixed"   the code now: the time the server got the request (`at`,    *)
(*             one now()) for every check and as created_at; grades count  *)
(*             created_at < ends_at                                        *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Reqs,      \* requests, e.g. {"r1", "r2"}
          MaxTime,   \* the clock runs 0..MaxTime
          Start,     \* starts_at
          Ends,      \* the ends_at values the teacher may set
          MaxEdits,  \* changes of the end, at most
          Design     \* "old", "filter" or "fixed"

ASSUME Start \in 0..MaxTime /\ Ends \subseteq 0..MaxTime /\ Ends # {}
       /\ Design \in {"old", "filter", "fixed"}

VARIABLES now,    \* the database's clock
          end,    \* ends_at
          edits,  \* changes of the end so far
          req     \* Reqs -> the request: step, what it saw, what came of it

vars == <<now, end, edits, req>>

Steps == {"new", "arrived", "status", "locked", "done"}
Blank == [step |-> "new", arr |-> 0, editsAtArr |-> 0, inRoom |-> FALSE,
          open |-> FALSE, examOn |-> FALSE, accepted |-> FALSE, created |-> 0]

\* The exam is on at time t (the same window as the assignment being open).
On(t) == Start <= t /\ t < end
\* The time a check uses: the request's `at`, or now().
CheckTime(r) == IF Design = "fixed" THEN req[r].arr ELSE now

Init == /\ now = 0
        /\ end \in Ends
        /\ edits = 0
        /\ req \in [Reqs -> {[Blank EXCEPT !.inRoom = b] : b \in BOOLEAN}]

Tick == /\ now < MaxTime
        /\ now' = now + 1
        /\ UNCHANGED <<end, edits, req>>

\* The teacher saves another end (to any time: bringing it forward ends the exam).
Edit == /\ edits < MaxEdits
        /\ \E e \in Ends : e # end /\ end' = e
        /\ edits' = edits + 1
        /\ UNCHANGED <<now, req>>

Arrive(r) == /\ req[r].step = "new"
             /\ req' = [req EXCEPT ![r].step = "arrived", ![r].arr = now, ![r].editsAtArr = edits]
             /\ UNCHANGED <<now, end, edits>>

\* getSubmitTargets: open (not upcoming, not ended), at the check's time.
Status(r) == /\ req[r].step = "arrived"
             /\ req' = [req EXCEPT ![r].step = "status", ![r].open = On(CheckTime(r))]
             /\ UNCHANGED <<now, end, edits>>

\* examLock: whether an exam is on, at the check's time.
Lock(r) == /\ req[r].step = "status"
           /\ req' = [req EXCEPT ![r].step = "locked", ![r].examOn = On(CheckTime(r))]
           /\ UNCHANGED <<now, end, edits>>

\* The INSERT (or the refusal), in its transaction.
Record(r) == LET ok == req[r].open /\ (req[r].examOn => req[r].inRoom) IN
             /\ req[r].step = "locked"
             /\ req' = [req EXCEPT ![r].step = "done", ![r].accepted = ok,
                                   ![r].created = IF Design = "fixed" THEN req[r].arr ELSE now]
             /\ UNCHANGED <<now, end, edits>>

Next == Tick \/ Edit \/ \E r \in Reqs : Arrive(r) \/ Status(r) \/ Lock(r) \/ Record(r)
Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
\* What the grades count, read now.
Counted(r) == /\ req[r].step = "done" /\ req[r].accepted
              /\ (Design = "old" \/ req[r].created < end)

TypeOK == /\ now \in 0..MaxTime /\ end \in Ends /\ edits \in 0..MaxEdits
          /\ \A r \in Reqs : req[r].step \in Steps

(* Rule 1: got before the deadline, from where the exam may be taken, and  *)
(* the deadline not moved meanwhile: it counts.                            *)
OnTimeCounts == \A r \in Reqs :
  (/\ req[r].step = "done"
   /\ On(req[r].arr) /\ req[r].inRoom
   /\ edits = req[r].editsAtArr) => Counted(r)

(* Rule 2, and rule 1 the other way: nothing counts that the server got at *)
(* or after the deadline as it is now (brought forward included).          *)
NothingLateCounts == \A r \in Reqs : Counted(r) => req[r].arr < end

(* The exam room: nothing counts that came from elsewhere while the exam   *)
(* was on (as it is now).                                                  *)
OnlyFromTheRoom == \A r \in Reqs : (Counted(r) /\ On(req[r].arr)) => req[r].inRoom
=============================================================================
