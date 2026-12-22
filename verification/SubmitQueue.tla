---------------------------- MODULE SubmitQueue ----------------------------
(***************************************************************************)
(* The site taking submissions and the worker's queue, against students    *)
(* who send as many requests as they can, at once.                         *)
(*                                                                         *)
(* Submitting (web/src/app/(app)/problems/[id]/actions.ts): a student may  *)
(* have MaxQueued submissions PENDING or JUDGING. Each request has a key of*)
(* its own, so requests sent together don't wait for each other, and Nginx *)
(* lets Burst of them through at once (limit_req burst). Design "locked"   *)
(* (throttled() in record()): counted and inserted in one transaction,     *)
(* holding a lock per student (pg_advisory_xact_lock). "now", as it was:   *)
(* counted first, outside any transaction, and inserted later.             *)
(*                                                                         *)
(* The worker (db.rs claim) takes submissions, Slots at a time. Claim      *)
(* "fair": the oldest of the student served longest ago (never first):     *)
(* round robin. "fifo", as it was: the oldest. A malicious submission holds*)
(* a slot for Big ticks (JudgeAdversary.tla: how long depends on the       *)
(* judging), an honest one for 1. The honest student sends one.            *)
(* Claims are one at a time here; two at the same moment (the second doesn't*)
(* see the first in judge_started_at) are tried in e2e/worker.test.mjs.    *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Honest, Attackers, MaxQueued, Burst, MaxSends, Slots, Big, Wait, Design, Claim

Users == {Honest} \cup Attackers
Cost(u) == IF u = Honest THEN 1 ELSE Big
Sends(u) == IF u = Honest THEN 1 ELSE MaxSends

VARIABLES sent, deciding, queue, running, waited, claims, served
vars == <<sent, deciding, queue, running, waited, claims, served>>

Count(s, u) == Cardinality({k \in 1..Len(s) : s[k] = u})
Busy(u) == Cardinality({k \in 1..Len(running) : running[k].u = u})
Queued(u) == Count(queue, u) + Busy(u)                \* PENDING or JUDGING

Init == /\ sent = [u \in Users |-> 0] /\ deciding = [u \in Users |-> 0]
        /\ queue = <<>> /\ running = <<>> /\ waited = 0
        /\ claims = 0 /\ served = [u \in Users |-> 0]   \* when last taken; 0 = never

\* A request passes decide(): under MaxQueued, by what is in the table.
Decide(u) ==
  /\ sent[u] < Sends(u) /\ deciding[u] < Burst
  /\ Queued(u) < MaxQueued
  /\ sent' = [sent EXCEPT ![u] = @ + 1]
  /\ IF Design = "locked"
     THEN queue' = Append(queue, u) /\ UNCHANGED deciding      \* checked and inserted under the lock
     ELSE deciding' = [deciding EXCEPT ![u] = @ + 1] /\ UNCHANGED queue
  /\ UNCHANGED <<running, waited, claims, served>>

\* record(): the INSERT, some time after its decide().
Insert(u) ==
  /\ deciding[u] > 0
  /\ deciding' = [deciding EXCEPT ![u] = @ - 1]
  /\ queue' = Append(queue, u)
  /\ UNCHANGED <<sent, running, waited, claims, served>>

\* Which queued submission the worker takes.
Pick == IF Claim = "fifo" THEN 1
        ELSE CHOOSE k \in 1..Len(queue) :
               /\ \A j \in 1..Len(queue) : served[queue[k]] <= served[queue[j]]
               /\ \A j \in 1..k-1 : served[queue[j]] > served[queue[k]]

CanClaim == Len(running) < Slots /\ queue # <<>>
ClaimOne ==
  /\ CanClaim
  /\ LET k == Pick IN
       /\ running' = Append(running, [u |-> queue[k], left |-> Cost(queue[k])])
       /\ queue' = SubSeq(queue, 1, k - 1) \o SubSeq(queue, k + 1, Len(queue))
       /\ served' = [served EXCEPT ![queue[k]] = claims + 1]
  /\ claims' = claims + 1
  /\ UNCHANGED <<sent, deciding, waited>>

\* Time passes once the free slots are taken (the worker is woken by NOTIFY).
Tick ==
  /\ running # <<>> /\ ~CanClaim
  /\ running' = SelectSeq([k \in 1..Len(running) |-> [running[k] EXCEPT !.left = @ - 1]], LAMBDA r : r.left > 0)
  /\ waited' = IF Count(queue, Honest) > 0 THEN waited + 1 ELSE waited
  /\ UNCHANGED <<sent, deciding, queue, claims, served>>

Next == \/ \E u \in Users : Decide(u) \/ Insert(u)
        \/ ClaimOne \/ Tick
Spec == Init /\ [][Next]_vars

TypeOK == /\ \A u \in Users : sent[u] <= Sends(u) /\ deciding[u] <= Burst
          /\ Len(running) <= Slots

\* No student has more than MaxQueued submissions waiting or being judged.
QueueCap == \A u \in Users : Queued(u) <= MaxQueued

\* The honest student's submission waits no longer than Wait for a slot.
HonestWait == waited <= Wait
=============================================================================
