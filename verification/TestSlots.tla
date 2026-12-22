------------------------------ MODULE TestSlots ------------------------------
(***************************************************************************)
(* The queue for 測試 (web/src/lib/test-slots.ts, withTestSlot): at most   *)
(* Max tests run at once, at most MaxWait wait (each for MAX_WAIT_MS at    *)
(* most), one test per user at a time, and a cooldown after each.          *)
(*                                                                         *)
(* JavaScript runs one piece of code at a time: what lies between two      *)
(* awaits runs whole, and nothing else runs in it. Each action below is    *)
(* one such piece; between them, anything else may run (other requests,   *)
(* timers). A user's request:                                              *)
(*                                                                         *)
(*   idle --Arrive--> granted --Start--> working --Finish/Fail--> idle     *)
(*                    waiting --(slot passed on)--> handed --Start--> ...  *)
(*                    waiting --Timeout--> denied --Deny--> idle           *)
(*                    denied (the queue is full) --Deny--> idle            *)
(*                                                                         *)
(* "granted", "handed", "denied": takeSlot's promise is settled, the code  *)
(* after it has not run yet ("handed": through passSlotOn). The code after *)
(* `await takeSlot()` comes later. A second request from a user who       *)
(* has one in progress, or who is cooling down, is refused at once.        *)
(*                                                                         *)
(* Design "now" is the code. The others are changes the checks must catch: *)
(*   "decrement"  passSlotOn always frees the slot, and the waiter takes   *)
(*                one again when it runs (the obvious way to write it)     *)
(*   "noFinally"  the slot is given back only when the test succeeds       *)
(*   "noBusy"     no `busy` check: two tests of one user at once           *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS Users,    \* e.g. {"u1", "u2", "u3"}
          Max,      \* MAX_RUNNING
          MaxWait,  \* MAX_WAITING
          Design    \* "now", "decrement", "noFinally" or "noBusy"

ASSUME Max >= 1 /\ MaxWait >= 1 /\ Design \in {"now", "decrement", "noFinally", "noBusy"}

\* A user has at most two requests in the model, so that "noBusy" can show two at once.
Reqs == Users \X {1, 2}

VARIABLES phase,    \* Reqs -> "idle" | "waiting" | "granted" | "handed" | "denied" | "working"
          running,  \* state.running
          queue,    \* state.waiting, oldest first (a sequence of requests)
          busy,     \* state.busy
          resting,  \* state.resting
          cutIn     \* ghost: a request got a slot while an older one was waiting

vars == <<phase, running, queue, busy, resting, cutIn>>

Phases == {"idle", "waiting", "granted", "handed", "denied", "working"}
Holding == {r \in Reqs : phase[r] \in {"granted", "handed", "working"}}
\* "decrement": a waiter handed the slot takes it only when its code runs.
Counted == IF Design = "decrement" THEN {r \in Reqs : phase[r] \in {"granted", "working"}} ELSE Holding
InQueue(r) == \E i \in 1..Len(queue) : queue[i] = r
Remove(s, r) == SelectSeq(s, LAMBDA x : x # r)

Init == /\ phase = [r \in Reqs |-> "idle"]
        /\ running = 0 /\ queue = <<>> /\ busy = {} /\ resting = {}
        /\ cutIn = FALSE

\* withTestSlot up to `await takeSlot()`: the checks, busy.add, takeSlot.
\* The second request of a user exists only to show what `busy` prevents.
Arrive(r) ==
  LET u == r[1] IN
  /\ phase[r] = "idle"
  /\ r[2] = 2 => phase[<<u, 1>>] # "idle"
  /\ IF (Design # "noBusy" /\ u \in busy) \/ u \in resting
     THEN UNCHANGED vars                                  \* refused at once (429)
     ELSE /\ busy' = busy \cup {u}
          /\ IF running < Max
             THEN /\ running' = running + 1
                  /\ phase' = [phase EXCEPT ![r] = "granted"]
                  /\ cutIn' = (cutIn \/ Len(queue) > 0)
                  /\ UNCHANGED queue
             ELSE IF Len(queue) >= MaxWait
             THEN /\ phase' = [phase EXCEPT ![r] = "denied"]
                  /\ UNCHANGED <<running, queue, cutIn>>
             ELSE /\ queue' = Append(queue, r)
                  /\ phase' = [phase EXCEPT ![r] = "waiting"]
                  /\ UNCHANGED <<running, cutIn>>
          /\ UNCHANGED resting

\* MAX_WAIT_MS passed in the queue: out of it, told no.
Timeout(r) == /\ phase[r] = "waiting" /\ InQueue(r)
              /\ queue' = Remove(queue, r)
              /\ phase' = [phase EXCEPT ![r] = "denied"]
              /\ UNCHANGED <<running, busy, resting, cutIn>>

\* The code after `await takeSlot()`, told no: the outer finally.
Deny(r) == /\ phase[r] = "denied"
           /\ phase' = [phase EXCEPT ![r] = "idle"]
           /\ busy' = busy \ {r[1]}
           /\ UNCHANGED <<running, queue, resting, cutIn>>

\* The code after `await takeSlot()`, given a slot: work() starts.
Start(r) == /\ phase[r] \in {"granted", "handed"}
            /\ phase' = [phase EXCEPT ![r] = "working"]
            /\ IF Design = "decrement" /\ phase[r] = "handed"
               THEN /\ running' = running + 1
                    /\ cutIn' = (cutIn \/ running + 1 > Max)
               ELSE UNCHANGED <<running, cutIn>>
            /\ UNCHANGED <<queue, busy, resting>>

\* work() settles. The inner finally (cooldown, passSlotOn) and the outer one
\* (busy.delete) run in the same piece of code. passSlotOn: the slot goes
\* straight to whoever waited longest (turn(true) clears its timer), or is freed.
Release(r) ==
  /\ phase' = IF Len(queue) > 0 THEN [phase EXCEPT ![r] = "idle", ![Head(queue)] = "handed"]
                                ELSE [phase EXCEPT ![r] = "idle"]
  /\ queue' = IF Len(queue) > 0 THEN Tail(queue) ELSE queue
  /\ running' = IF Design = "decrement" \/ Len(queue) = 0 THEN running - 1 ELSE running
  /\ resting' = resting \cup {r[1]}
  /\ busy' = busy \ {r[1]}
  /\ UNCHANGED cutIn

Finish(r) == phase[r] = "working" /\ Release(r)

\* work() throws (go-judge down, a timeout): the same, through the finally;
\* "noFinally" skips the inner one: the slot is never given back.
Fail(r) == /\ phase[r] = "working"
           /\ IF Design = "noFinally"
              THEN /\ phase' = [phase EXCEPT ![r] = "idle"]
                   /\ busy' = busy \ {r[1]}
                   /\ UNCHANGED <<running, queue, resting, cutIn>>
              ELSE Release(r)

\* COOLDOWN_MS after a test, or as long as its programs ran (SharedSandbox.tla).
Rested(u) == /\ u \in resting
             /\ resting' = resting \ {u}
             /\ UNCHANGED <<phase, running, queue, busy, cutIn>>

Next == \/ \E r \in Reqs : Arrive(r) \/ Timeout(r) \/ Deny(r) \/ Start(r) \/ Finish(r) \/ Fail(r)
        \/ \E u \in Users : Rested(u)

\* Code after an await runs, timers fire, and work() settles: every fetch in it
\* has a time limit (go-judge.ts: AbortSignal.timeout).
Spec == /\ Init /\ [][Next]_vars
        /\ \A r \in Reqs : /\ WF_vars(Start(r)) /\ WF_vars(Deny(r)) /\ WF_vars(Timeout(r))
                           /\ WF_vars(Finish(r) \/ Fail(r))
        /\ \A u \in Users : WF_vars(Rested(u))

-----------------------------------------------------------------------------
TypeOK == /\ phase \in [Reqs -> Phases]
          /\ running \in 0..(Max + Cardinality(Reqs))
          /\ busy \subseteq Users /\ resting \subseteq Users

\* No slot is lost or made up: running is exactly the tests holding one.
SlotsMatch == running = Cardinality(Counted)
\* At most Max tests at once, at most MaxWait waiting.
Bounded == running <= Max /\ Len(queue) <= MaxWait
\* One test per user at a time.
OnePerUser == \A u \in Users : phase[<<u, 1>>] = "idle" \/ phase[<<u, 2>>] = "idle"
\* Whoever waits is in the queue, and only they.
QueueHonest == \A r \in Reqs : InQueue(r) <=> phase[r] = "waiting"
\* Nobody gets a slot ahead of someone already waiting, nor beyond Max.
NoCutIn == ~cutIn

\* Every request gets its answer: the result, or 429.
AllAnswered == \A r \in Reqs : (phase[r] # "idle") ~> (phase[r] = "idle")
=============================================================================
