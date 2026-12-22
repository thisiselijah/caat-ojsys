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
(* "weighted": the oldest, each counting as sent later by a penalty:      *)
(* UsageWeight per tick of judging its student has used, and AheadPenalty  *)
(* for each of their own before it, at most Cap. "uncapped": the same      *)
(* without Cap. "fifo", as it was first: the oldest.                       *)
(* "limited", the code: weighted, and a student gets another slot only if   *)
(* one stays free after it; one who has used HeavyUse has at most one, and *)
(* all such together leave one. Attackers start with Past ticks used.      *)
(* A malicious submission holds a slot for Big ticks (JudgeAdversary.tla:  *)
(* how long depends on the judging), an honest one for 1. The honest       *)
(* student sends one.                                                      *)
(* Used time is never forgotten here (the code forgets it after            *)
(* USAGE_WINDOW). Claims are one at a time, as in one worker process       *)
(* (CLAIMING in db.rs).                                                    *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Honest, Attackers, MaxQueued, Burst, MaxSends, Slots, Big, Wait, Design, Claim,
          UsageWeight, AheadPenalty, Cap, HeavyUse, Past

Users == {Honest} \cup Attackers
Cost(u) == IF u = Honest THEN 1 ELSE Big
Sends(u) == IF u = Honest THEN 1 ELSE MaxSends

VARIABLES sent, deciding, running, waited,
          queue,      \* what waits, oldest first: [u |-> student, at |-> when it was sent]
          now, used,  \* the time, and the ticks of judging each student has had
          overtook    \* the most a submission taken was sent after one left waiting
vars == <<sent, deciding, queue, running, waited, now, used, overtook>>

Count(s, u) == Cardinality({k \in 1..Len(s) : s[k].u = u})
Busy(u) == Cardinality({k \in 1..Len(running) : running[k].u = u})
Queued(u) == Count(queue, u) + Busy(u)                \* PENDING or JUDGING

Init == /\ sent = [u \in Users |-> 0] /\ deciding = [u \in Users |-> 0]
        /\ queue = <<>> /\ running = <<>> /\ waited = 0
        /\ now = 0 /\ used = [u \in Users |-> IF u = Honest THEN 0 ELSE Past] /\ overtook = 0

\* A request passes decide(): under MaxQueued, by what is in the table.
Decide(u) ==
  /\ sent[u] < Sends(u) /\ deciding[u] < Burst
  /\ Queued(u) < MaxQueued
  /\ sent' = [sent EXCEPT ![u] = @ + 1]
  /\ IF Design = "locked"
     THEN queue' = Append(queue, [u |-> u, at |-> now]) /\ UNCHANGED deciding      \* checked and inserted under the lock
     ELSE deciding' = [deciding EXCEPT ![u] = @ + 1] /\ UNCHANGED queue
  /\ UNCHANGED <<running, waited, now, used, overtook>>

\* record(): the INSERT, some time after its decide().
Insert(u) ==
  /\ deciding[u] > 0
  /\ deciding' = [deciding EXCEPT ![u] = @ - 1]
  /\ queue' = Append(queue, [u |-> u, at |-> now])
  /\ UNCHANGED <<sent, running, waited, now, used, overtook>>

\* Which queued submission the worker takes: the lowest rank, then the oldest.
Min(a, b) == IF a < b THEN a ELSE b
Penalty(k) ==
  LET u == queue[k].u
      p == UsageWeight * used[u]
           + AheadPenalty * (Busy(u) + Cardinality({j \in 1..k-1 : queue[j].u = u}))
  IN CASE Claim = "fifo" -> 0 [] Claim = "uncapped" -> p [] OTHER -> Min(p, Cap)
Rank(k) == queue[k].at + Penalty(k)
\* May the student have a slot (another one) now?
Heavy(u) == used[u] >= HeavyUse
Allowed(k) ==
  LET u == queue[k].u IN
  \/ Claim # "limited"
  \/ IF Heavy(u)
     THEN /\ Busy(u) = 0
          /\ \/ Slots = 1
             \/ Cardinality({r \in 1..Len(running) : Heavy(running[r].u)}) < Slots - 1
     ELSE Busy(u) = 0 \/ Len(running) + 2 <= Slots
May == {k \in 1..Len(queue) : Allowed(k)}
Pick == CHOOSE k \in May :
          /\ \A j \in May : Rank(k) <= Rank(j)
          /\ \A j \in May : j < k => Rank(k) < Rank(j)
Oldest == CHOOSE k \in May : \A j \in May : k <= j

CanClaim == Len(running) < Slots /\ May # {}
ClaimOne ==
  /\ CanClaim
  /\ LET k == Pick IN
       /\ running' = Append(running, [u |-> queue[k].u, left |-> Cost(queue[k].u)])
       /\ queue' = SubSeq(queue, 1, k - 1) \o SubSeq(queue, k + 1, Len(queue))
       \* Overtaken: those that could have been taken now (the queue is oldest first).
       /\ overtook' = IF queue[k].at - queue[Oldest].at > overtook THEN queue[k].at - queue[Oldest].at ELSE overtook
  /\ UNCHANGED <<sent, deciding, waited, now, used>>

\* Time passes once the free slots are taken (the worker is woken by NOTIFY).
Tick ==
  /\ running # <<>> /\ ~CanClaim
  /\ running' = SelectSeq([k \in 1..Len(running) |-> [running[k] EXCEPT !.left = @ - 1]], LAMBDA r : r.left > 0)
  /\ waited' = IF Count(queue, Honest) > 0 THEN waited + 1 ELSE waited
  /\ now' = now + 1
  /\ used' = [u \in Users |-> used[u] + Busy(u)]
  /\ UNCHANGED <<sent, deciding, queue, overtook>>

Next == \/ \E u \in Users : Decide(u) \/ Insert(u)
        \/ ClaimOne \/ Tick
Spec == Init /\ [][Next]_vars

TypeOK == /\ \A u \in Users : sent[u] <= Sends(u) /\ deciding[u] <= Burst
          /\ Len(running) <= Slots

\* No student has more than MaxQueued submissions waiting or being judged.
QueueCap == \A u \in Users : Queued(u) <= MaxQueued

\* The honest student's submission waits no longer than Wait for a slot.
HonestWait == waited <= Wait

\* No starvation: whatever is sent more than Cap after a submission waits behind it.
\* What was sent before that is finite (MaxQueued each), so its turn comes.
NoStarvation == overtook <= Cap

\* The limits never leave a queue standing: with nothing being judged, something can be.
\* Every submission ends, so whoever is held back by the limits gets a slot again.
NeverStuck == (queue # <<>> /\ running = <<>>) => May # {}

\* No student has all the slots.
NeverAll == Slots > 1 => \A u \in Users : Busy(u) < Slots
=============================================================================
